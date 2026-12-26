import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { bindHoldToDelete, styleButton } from "./button_style.js";
import { closeOnBackdropClick, logColors, showCenteredDialog } from "./dialog.js";
import { readLiveSampler, workflowChanges, workflowSnapshot } from "./workflow_reference.js";
import { addWatchSettings } from "./watch_settings.js";
import { findWatchPath, showWatchSpotlight, watchColors } from "./watch_spotlight.js";
import { bindNodeTitleHelp } from "./node_help.js";
import { createWatchEye, createFloatingWatchEye, watchCanvasBounds, watchEyeState } from "./watch_eye.js";

const referenceKey = "cardbooru_workflow_reference";
const settingsKey = "cardbooru_watch_settings";
const maxReferenceBytes = 32 * 1024 * 1024;
const referenceIdPattern = /^(?:[0-9a-f]{12}|[0-9a-f]{32})$/;
const liveWatchNodes = new Map();

async function readReference(file) {
    if (file.size > maxReferenceBytes) throw new Error("The maximum file size is 32 MB.");
    if (/\.json$/i.test(file.name)) return JSON.parse(await file.text());
    if (/\.png$/i.test(file.name)) {
        const response = await api.fetchApi("/cardbooru/workflow-reference", {method: "POST", body: file});
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not read the PNG.");
        return data;
    }
    throw new Error("Choose a PNG or JSON file.");
}

function isSavedWorkflowPath(path) {
    return typeof path === "string" && /\.json$/i.test(path)
        && path.split("/").every(part => part && part !== "." && part !== ".." && !part.includes("\\"));
}

async function readSavedReference(path) {
    if (!isSavedWorkflowPath(path)) throw new Error("Invalid saved workflow path.");
    const response = await api.fetchApi("/userdata/" + encodeURIComponent("workflows/" + path), {cache: "no-store"});
    if (!response.ok) throw new Error(`Could not read the saved workflow (HTTP ${response.status}).`);
    const file = await response.blob();
    if (file.size > maxReferenceBytes) throw new Error("The maximum file size is 32 MB.");
    return JSON.parse(await file.text());
}

async function listSavedWorkflows() {
    const response = await api.fetchApi("/userdata?dir=workflows&recurse=true", {cache: "no-store"});
    if (response.status === 404) return [];
    if (!response.ok) throw new Error(`Could not list saved workflows (HTTP ${response.status}).`);
    const paths = await response.json();
    return paths.filter(isSavedWorkflowPath).sort((a, b) => a.localeCompare(b, undefined, {numeric: true}));
}

async function writeCheckpoint(snapshot, id, name, kind) {
    const response = await api.fetchApi("/cardbooru/checkpoint", {method: "POST",
        headers: {"Content-Type": "application/json"}, body: JSON.stringify({snapshot, id, name, kind})});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not save the checkpoint.");
    if (typeof data.id !== "string" || !referenceIdPattern.test(data.id)) throw new Error("Invalid checkpoint ID returned by server.");
    return {id: data.id, name: typeof data.name === "string" ? data.name : name};
}

async function readCheckpoint(id) {
    if (typeof id !== "string" || !referenceIdPattern.test(id)) throw new Error("Invalid checkpoint ID.");
    const response = await api.fetchApi("/cardbooru/checkpoint/" + id, {cache: "no-store"});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not read the checkpoint.");
    return data;
}

function currentWorkflowName(graph) {
    // The workspace store exposes the current ComfyUI workflow, including its filename.
    const workflow = app.extensionManager?.workflow?.activeWorkflow ?? app.workflowManager?.activeWorkflow;
    if (workflow && (!workflow.graph || workflow.graph === graph || workflow.graph.rootGraph === graph)) {
        const filename = workflow.filename || workflow.path || workflow.name;
        if (typeof filename === "string" && filename.trim()) return filename.split(/[\\/]/).at(-1);
    }
    return typeof graph?.title === "string" && graph.title.trim() ? graph.title : "Untitled workflow";
}

function activeCheckpointIds() {
    return new Set([...liveWatchNodes.keys()].map(node => node.properties?.[referenceKey]?.checkpointId).filter(Boolean));
}

async function deleteCheckpointFile(id, modified) {
    const response = await api.fetchApi("/cardbooru/checkpoint/delete", {method: "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({id, modified})});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not delete reference.");
    for (const [node, clear] of liveWatchNodes) {
        if (node.properties?.[referenceKey]?.checkpointId === id) clear();
    }
}

function formatCacheSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

function openPanel(label, onBack = null) {
    const dialog = document.createElement("dialog");
    dialog.setAttribute("aria-label", label);
    dialog.style.cssText = "width:620px;padding:16px;background:var(--comfy-menu-bg,#242424);color:var(--fg-color,#eee);border:1px solid var(--border-color,#666);border-radius:8px";
    const title = document.createElement("strong");
    title.textContent = label;
    const close = styleButton(document.createElement("button"));
    close.textContent = onBack ? "Back" : "Close";
    close.style.float = "right";
    close.addEventListener("click", () => {
        if (!dialog.open || close.disabled) return;
        dialog.close();
        onBack?.();
    });
    const content = document.createElement("div");
    content.style.cssText = "margin:12px 0 0;overflow-wrap:anywhere;white-space:pre-wrap";
    dialog.append(close, title, content);
    dialog.addEventListener("close", () => dialog.remove(), {once: true});
    const panel = {dialog, content, hasPendingChanges: false};
    closeOnBackdropClick(dialog, () => !panel.hasPendingChanges);
    dialog.addEventListener("cancel", event => {
        if (panel.hasPendingChanges) event.preventDefault();
    });
    document.body.append(dialog);
    showCenteredDialog(dialog);
    return panel;
}

function bindCheckpointTooltip(dialog, button, text) {
    const popup = document.createElement("div");
    popup.setAttribute("popover", "manual");
    popup.setAttribute("role", "tooltip");
    popup.textContent = text;
    popup.style.cssText = "position:fixed;inset:auto;margin:0;padding:10px 12px;max-width:min(320px,80vw);box-sizing:border-box;white-space:normal;background:var(--comfy-menu-bg,#242424);color:var(--fg-color,#eee);border:1px solid var(--border-color,#777);border-radius:6px;font:12px/1.6 sans-serif;box-shadow:0 4px 14px #0006;pointer-events:none";
    button.setAttribute("aria-description", text);
    dialog.append(popup);
    const show = () => {
        if (!dialog.open || !popup.showPopover) return;
        if (!popup.matches(":popover-open")) popup.showPopover();
        const anchor = button.getBoundingClientRect();
        const box = popup.getBoundingClientRect();
        popup.style.left = `${Math.max(8, Math.min(anchor.left + (anchor.width - box.width) / 2, window.innerWidth - box.width - 8))}px`;
        popup.style.top = `${Math.max(8, anchor.bottom + box.height + 6 > window.innerHeight ? anchor.top - box.height - 6 : anchor.bottom + 6)}px`;
    };
    const hide = () => {
        if (popup.matches?.(":popover-open")) popup.hidePopover();
    };
    for (const event of ["mouseenter", "focus"]) button.addEventListener(event, show);
    for (const event of ["mouseleave", "blur", "click"]) button.addEventListener(event, hide);
    dialog.addEventListener("close", hide, {once: true});
    return description => {
        popup.textContent = description;
        button.setAttribute("aria-description", description);
        if (button.hidden || button.disabled) hide();
    };
}

app.registerExtension({
    name: "Cardbooru.EyeOfSauron",
    nodeCreated(node) {
        if (node.comfyClass !== "CardbooruEyeOfSauron" && node.type !== "CardbooruEyeOfSauron") return;
        if (liveWatchNodes.has(node)) return;
        liveWatchNodes.set(node, clearReference);
        const picker = document.createElement("input");
        picker.type = "file";
        picker.accept = ".png,.json";
        let status = "";
        let reading = false;
        let savedReferenceLoad = null;
        let comparison = 0;
        let checking = false;
        let watchResult = "idle";
        let executionFailed = false;
        let eye = null;
        let cancelReferenceDialog = null;
        const activeExecutions = new Map();
        const executionEndEvents = ["execution_success", "execution_error", "execution_interrupted"];

        function ownerGraph() {
            return node.graph?.rootGraph ?? node.graph;
        }

        function updateEye() {
            eye?.setState(watchEyeState({
                failed: executionFailed, reading, checking, result: watchResult,
                running: activeExecutions.size > 0, hasReference: !!node.properties?.[referenceKey],
            }));
        }

        function checkExecutionStart({detail}) {
            const graph = ownerGraph();
            if (!graph || !detail?.prompt_id || !detail.workflow_id || detail.workflow_id !== graph.id) return;
            activeExecutions.set(detail.prompt_id, graph);
            executionFailed = false;
            updateEye();
            if (!reading && node.properties?.[referenceKey]) void compare(undefined, graph);
        }

        function checkExecutionEnd({detail, type}) {
            const graph = ownerGraph();
            if (!detail?.prompt_id) return;
            const startedGraph = activeExecutions.get(detail.prompt_id);
            activeExecutions.delete(detail.prompt_id);
            // Prefer the workflow identity on the event. If the terminal event
            // omits it, only accept a prompt previously matched at execution_start.
            if (!graph || (detail.workflow_id ? detail.workflow_id !== graph.id : startedGraph !== graph)) return;
            if (type === "execution_error") executionFailed = true;
            else if (type === "execution_success") executionFailed = false;
            updateEye();
            if (!reading && node.properties?.[referenceKey]) void compare(undefined, graph);
        }

        // Linked workflows and fixed reference files are cached until Refresh or reconfiguration.
        // Legacy inline references can still be read from the node.
        function resolveSnapshot(saved) {
            if (!saved?.savedPath && !saved?.checkpointId) return Promise.resolve(saved?.snapshot);
            if (savedReferenceLoad?.reference === saved) return savedReferenceLoad.promise;
            const entry = {reference: saved};
            entry.promise = (saved.checkpointId ? readCheckpoint(saved.checkpointId) : readSavedReference(saved.savedPath).then(workflowSnapshot)).catch(error => {
                if (savedReferenceLoad === entry) savedReferenceLoad = null;
                throw error;
            });
            savedReferenceLoad = entry;
            return entry.promise;
        }
        const upload = styleButton(document.createElement("button"));
        upload.style.cssText += ";display:block;width:100%;min-width:0;height:28px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 6px";
        upload.setAttribute("aria-haspopup", "dialog");
        upload.onclick = () => {
            if (!reading) void chooseReference();
        };
        function clearReference() {
            delete node.properties[referenceKey];
            savedReferenceLoad = null;
            comparison++;
            checking = false;
            status = "";
            refreshLabel();
            setLog("idle");
            node.graph?.change?.();
        }
        function refreshLabel() {
            const saved = node.properties?.[referenceKey];
            upload.textContent = reading ? "Reading workflow…" : saved?.name || "Choose workflow PNG or JSON";
            upload.setAttribute("aria-label", upload.textContent);
            upload.disabled = reading;
            refreshButton.disabled = reading || !saved;
            updateEye();
            node.setDirtyCanvas?.(true, true);
        }
        function fitSize({initial = false, preserveHeight = false} = {}) {
            if (!node.size) return;
            // Establish the width before measuring the responsive eye panel.
            if (initial) node.setSize([280, node.size[1]]);
            const minimum = node.computeSize?.();
            if (!minimum) return;
            const width = node.size[0];
            const height = preserveHeight ? Math.max(node.size[1], minimum[1]) : minimum[1];
            node.setSize([width, height]);
        }
        const configure = node.onConfigure;
        node.onConfigure = function (...args) {
            const result = configure?.apply(this, args);
            status = "";
            activeExecutions.clear();
            executionFailed = false;
            checking = false;
            savedReferenceLoad = null;
            comparison++;
            const saved = node.properties?.[referenceKey];
            if (saved?.savedPath && Object.hasOwn(saved, "snapshot")) {
                const {snapshot, ...link} = saved;
                node.properties[referenceKey] = link;
            }
            watchResult = "idle";
            syncEyeVisibility();
            fitSize({preserveHeight: true});
            refreshLabel();
            setLog("idle");
            if (node.properties?.[referenceKey]) {
                requestAnimationFrame(() => {
                    if (node.graph) void compare();
                });
            }
            return result;
        };
        picker.addEventListener("change", async () => {
            const file = picker.files[0];
            picker.value = "";
            if (file) await setReference(file.name, () => readReference(file));
        });
        async function setReference(name, load, savedPath = null) {
            if (reading) return;
            const graph = ownerGraph();
            const previous = node.properties?.[referenceKey];
            status = "";
            reading = true;
            comparison++;
            refreshLabel();
            try {
                const snapshot = workflowSnapshot(await load());
                // Imported PNG/JSON references use the same persistent store as checkpoints.
                const stored = savedPath ? null : await writeCheckpoint(snapshot, undefined, name, "import");
                const reference = savedPath ? {name, savedPath} : {name: stored.name, checkpointId: stored.id, savedPath: null};
                if (ownerGraph() !== graph || previous !== node.properties?.[referenceKey]) return;
                (node.properties ??= {})[referenceKey] = reference;
                savedReferenceLoad = {reference, promise: Promise.resolve(snapshot)};
                node.graph?.change?.();
            } catch (error) {
                status = `Import failed: ${error.message}`;
            } finally {
                reading = false;
                refreshLabel();
                void compare();
            }
        }
        async function captureCheckpoint() {
            const graph = ownerGraph() ?? app.graph;
            const previous = node.properties?.[referenceKey];
            status = "";
            reading = true;
            comparison++;
            refreshLabel();
            try {
                const snapshot = workflowSnapshot(graph.serialize());
                readLiveSampler(snapshot, id => findWatchPath(graph, id).at(-1)?.node);
                const fixed = JSON.parse(JSON.stringify(snapshot));
                const stored = await writeCheckpoint(fixed, previous?.checkpoint === true ? previous.checkpointId : undefined, currentWorkflowName(graph), "checkpoint");
                if (ownerGraph() !== graph || previous !== node.properties?.[referenceKey]) return;
                const reference = {name: stored.name, checkpoint: true, checkpointId: stored.id, savedPath: null};
                (node.properties ??= {})[referenceKey] = reference;
                savedReferenceLoad = {reference, promise: Promise.resolve(fixed)};
                node.graph?.change?.();
            } catch (error) {
                status = `Checkpoint failed: ${error.message}`;
            } finally {
                reading = false;
                refreshLabel();
                if (ownerGraph() === graph) void compare(undefined, graph);
            }
        }
        async function selectCachedReference(entry) {
            if (reading) return;
            const graph = ownerGraph();
            const previous = node.properties?.[referenceKey];
            reading = true;
            status = "";
            comparison++;
            refreshLabel();
            try {
                const snapshot = await readCheckpoint(entry.id);
                if (ownerGraph() !== graph || previous !== node.properties?.[referenceKey]) return;
                const reference = {name: entry.name, checkpointId: entry.id, savedPath: null,
                    ...(entry.kind === "checkpoint" ? {checkpoint: true} : {})};
                (node.properties ??= {})[referenceKey] = reference;
                savedReferenceLoad = {reference, promise: Promise.resolve(snapshot)};
                node.graph?.change?.();
            } catch (error) {
                status = `Could not select cached reference: ${error.message}`;
            } finally {
                reading = false;
                refreshLabel();
                void compare();
            }
        }
        function manageCache() {
            const panel = openPanel("Manage Eye of Sauron cache", () => void chooseReference());
            const {dialog, content} = panel;
            const back = dialog.children[0];
            const summary = document.createElement("div");
            const note = document.createElement("small");
            note.textContent = "Hold Delete to permanently remove any reference, even if it is in use. Saved or exported workflows that point to it will lose their reference.";
            note.style.cssText = "display:block;margin:8px 0;color:var(--descrip-text,#aaa);white-space:normal";
            const list = document.createElement("div");
            list.style.cssText = "max-height:50vh;overflow:auto;display:grid;gap:6px";
            const feedback = document.createElement("div");
            feedback.setAttribute("role", "status");
            feedback.style.marginTop = "8px";
            content.append(summary, note, list, feedback);
            let holds = [], busy = false;
            const cancel = () => { if (dialog.open) dialog.close(); };
            cancelReferenceDialog = cancel;
            dialog.addEventListener("close", () => {
                for (const stop of holds) stop();
                if (cancelReferenceDialog === cancel) cancelReferenceDialog = null;
            }, {once: true});
            async function load() {
                summary.textContent = "Loading cache…";
                try {
                    const response = await api.fetchApi("/cardbooru/checkpoints", {cache: "no-store"});
                    const data = await response.json();
                    if (!response.ok) throw new Error(data.error || "Could not read the cache.");
                    if (!dialog.open) return;
                    for (const stop of holds) stop();
                    holds = [];
                    list.replaceChildren();
                    const entries = data.entries;
                    summary.textContent = `${entries.length} reference${entries.length === 1 ? "" : "s"} · ${formatCacheSize(entries.reduce((sum, entry) => sum + entry.size, 0))}`;
                    if (!data.scanComplete) summary.textContent += " · Saved-workflow scan incomplete";
                    if (!entries.length) list.textContent = "No cached references yet.";
                    const active = activeCheckpointIds();
                    for (const entry of entries) {
                        const selected = node.properties?.[referenceKey]?.checkpointId === entry.id;
                        const inUse = active.has(entry.id) || entry.workflows > 0;
                        const row = document.createElement("div");
                        row.style.cssText = "display:flex;align-items:center;gap:8px;padding:8px;border:1px solid var(--border-color,#555);border-radius:4px;min-width:0";
                        const info = document.createElement("div");
                        info.style.cssText = "flex:1;min-width:0;overflow-wrap:anywhere;white-space:normal";
                        const name = document.createElement("strong");
                        name.textContent = entry.name;
                        name.style.cssText = "display:block;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
                        name.setAttribute("aria-label", entry.name);
                        const details = document.createElement("small");
                        details.style.cssText = "display:block;color:var(--descrip-text,#aaa)";
                        const kind = entry.kind === "checkpoint" ? "Checkpoint" : entry.kind === "import" ? "Imported" : "Reference";
                        const state = selected ? "Selected" : inUse ? "In use" : "No known use";
                        details.textContent = `${kind} · ${formatCacheSize(entry.size)} · ${state} · Created ${new Date((entry.created ?? entry.modified) * 1000).toLocaleString()} · ${entry.id.slice(0, 8)}`;
                        if (!entry.valid) details.textContent += " · Invalid file";
                        info.append(name, details);
                        const use = styleButton(document.createElement("button"));
                        use.textContent = selected ? "Selected" : "Use";
                        use.disabled = selected || !entry.valid;
                        use.onclick = () => { if (busy || !dialog.open) return; dialog.close(); void selectCachedReference(entry); };
                        const remove = styleButton(document.createElement("button"));
                        remove.textContent = "Delete";
                        remove.title = inUse ? "Hold to delete this reference even if used by workflows" : "Hold to permanently delete the cached file";
                        holds.push(bindHoldToDelete(remove, async () => {
                            if (busy || !dialog.open) return;
                            busy = true;
                            panel.hasPendingChanges = true;
                            back.disabled = true;
                            feedback.textContent = "Deleting reference…";
                            try {
                                await deleteCheckpointFile(entry.id, entry.modified);
                                feedback.textContent = "Reference deleted.";
                                if (dialog.open) await load();
                            } catch (error) {
                                feedback.textContent = error.message;
                            } finally {
                                busy = false;
                                panel.hasPendingChanges = false;
                                back.disabled = false;
                            }
                        }));
                        row.append(info, use, remove);
                        list.append(row);
                    }
                } catch (error) {
                    summary.textContent = `Could not load cache: ${error.message}`;
                }
            }
            void load();
        }
        async function chooseReference() {
            const panel = openPanel("Choose workflow reference");
            const {dialog, content} = panel;
            const label = document.createElement("label");
            label.style.cssText = "display:grid;gap:6px";
            label.textContent = "Saved workflows";
            const selectWrap = document.createElement("span");
            selectWrap.style.cssText = "position:relative;display:block;min-width:0";
            const select = document.createElement("select");
            select.style.cssText = "appearance:none;box-sizing:border-box;width:100%;min-width:0;padding:7px 34px 7px 9px;border:1px solid var(--border-color,#666);border-radius:4px;background:var(--comfy-input-bg,#222);color:inherit;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
            const chevron = document.createElement("span");
            chevron.setAttribute("aria-hidden", "true");
            chevron.style.cssText = "position:absolute;right:14px;top:50%;width:6px;height:6px;border-right:2px solid currentColor;border-bottom:2px solid currentColor;transform:translateY(-75%) rotate(45deg);pointer-events:none";
            select.disabled = true;
            const placeholder = document.createElement("option");
            placeholder.value = "";
            placeholder.textContent = "Loading saved workflows…";
            select.append(placeholder);
            selectWrap.append(select, chevron);
            label.append(selectWrap);
            const actions = document.createElement("div");
            actions.style.cssText = "display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:10px";
            let paths = null, listFailed = false;
            let openingFilePicker = false;
            let cancelled = false;
            dialog.addEventListener("close", () => {
                const path = select.value;
                if (!cancelled && !openingFilePicker && !panel.hasPendingChanges && paths?.includes(path) && path !== node.properties?.[referenceKey]?.savedPath) {
                    void setReference(path, () => readSavedReference(path), path);
                }
            }, {once: true});
            const chooseFile = styleButton(document.createElement("button"));
            chooseFile.textContent = "Upload from...";
            chooseFile.onclick = () => {
                if (panel.hasPendingChanges || !dialog.open) return;
                openingFilePicker = true;
                dialog.close();
                picker.click();
            };
            const checkpoint = styleButton(document.createElement("button"));
            const createTooltip = "Save a fixed comparison point for the current workflow, including unsaved changes. Future edits are compared against this point.";
            const overwriteTooltip = "Set the current workflow as your new comparison baseline.";
            const updateCheckpointTooltip = bindCheckpointTooltip(dialog, checkpoint, createTooltip);
            bindCheckpointTooltip(dialog, chooseFile, "Import a workflow from a PNG or JSON file as a fixed reference.");
            checkpoint.onclick = async () => {
                if (reading || !dialog.open || panel.hasPendingChanges) return;
                panel.hasPendingChanges = true;
                feedback.hidden = true;
                syncControls();
                try {
                    await captureCheckpoint();
                    if (status && dialog.open) {
                        feedback.hidden = false;
                        feedback.textContent = status;
                    }
                } finally {
                    panel.hasPendingChanges = false;
                    if (dialog.open) syncControls();
                }
            };
            const remove = styleButton(document.createElement("button"));
            remove.textContent = "Delete selection";
            remove.style.gridColumn = "1";
            remove.style.gridRow = "2";
            remove.title = "Hold to clear the reference without deleting workflow or checkpoint files";
            remove.setAttribute("aria-label", "Hold Delete selection to clear the workflow reference");
            remove.disabled = !node.properties?.[referenceKey];
            const cancelDeleteHold = bindHoldToDelete(remove, () => {
                if (!dialog.open || panel.hasPendingChanges) return;
                clearReference();
                feedback.hidden = true;
                syncControls();
            });
            let cancelCheckpointHold = () => {};
            const cancelDialog = () => {
                cancelled = true;
                cancelDeleteHold();
                cancelCheckpointHold();
                if (dialog.open) dialog.close();
            };
            cancelReferenceDialog = cancelDialog;
            dialog.addEventListener("close", () => {
                cancelDeleteHold();
                cancelCheckpointHold();
                if (cancelReferenceDialog === cancelDialog) cancelReferenceDialog = null;
            }, {once: true});
            const manage = styleButton(document.createElement("button"));
            manage.textContent = "Manage cache";
            manage.onclick = () => {
                if (!dialog.open || panel.hasPendingChanges) return;
                cancelled = true;
                dialog.close();
                manageCache();
            };
            for (const button of [chooseFile, checkpoint, manage, remove]) button.style.whiteSpace = "normal";
            actions.append(chooseFile, checkpoint, manage, remove);
            const deleteCheckpoint = styleButton(document.createElement("button"));
            deleteCheckpoint.textContent = "Delete checkpoint";
            deleteCheckpoint.style.gridColumn = "2";
            deleteCheckpoint.style.gridRow = "2";
            deleteCheckpoint.style.whiteSpace = "normal";
            deleteCheckpoint.setAttribute("aria-label", "Hold Delete checkpoint to permanently remove the selected checkpoint");
            const deleteTooltip = "Hold to permanently delete this checkpoint, even if used by other workflows.";
            const updateDeleteTooltip = bindCheckpointTooltip(dialog, deleteCheckpoint, deleteTooltip);
            const feedback = document.createElement("div");
            feedback.setAttribute("role", "status");
            feedback.style.cssText = "grid-column:1/-1;color:var(--fg-color,#eee);white-space:normal";
            feedback.hidden = true;
            actions.append(deleteCheckpoint, feedback);

            function syncControls() {
                const reference = node.properties?.[referenceKey];
                const hasCheckpoint = reference?.checkpoint === true;
                const busy = panel.hasPendingChanges;
                const savedPath = reference?.savedPath;
                const linked = paths?.includes(savedPath);
                // The empty-valued option represents the active cached reference (or no selection).
                // It is never treated as a saved-workflow path when the dialog closes.
                placeholder.textContent = !linked && reference?.name ? reference.name
                    : listFailed ? "Saved workflows unavailable"
                    : paths === null ? "Loading saved workflows."
                    : paths.length ? "Select a saved workflow." : "No saved workflows found";
                select.value = linked ? savedPath : "";
                select.disabled = busy || !paths?.length;
                checkpoint.textContent = hasCheckpoint ? "Overwrite checkpoint" : "Create checkpoint";
                updateCheckpointTooltip(hasCheckpoint ? overwriteTooltip : createTooltip);
                deleteCheckpoint.hidden = !hasCheckpoint;
                deleteCheckpoint.disabled = busy || !hasCheckpoint;
                updateDeleteTooltip(deleteTooltip);
                remove.disabled = busy || !reference;
                for (const button of [chooseFile, checkpoint, manage, dialog.children[0]]) button.disabled = busy;
            }

            cancelCheckpointHold = bindHoldToDelete(deleteCheckpoint, async () => {
                const selected = node.properties?.[referenceKey];
                if (!dialog.open || panel.hasPendingChanges || selected?.checkpoint !== true) return;
                panel.hasPendingChanges = true;
                syncControls();
                feedback.hidden = false;
                feedback.textContent = "Deleting checkpoint.";
                try {
                    if (selected.checkpointId) await deleteCheckpointFile(selected.checkpointId);
                    if (node.properties?.[referenceKey] === selected) clearReference();
                    feedback.hidden = true;
                } catch (error) {
                    feedback.textContent = error.message;
                } finally {
                    panel.hasPendingChanges = false;
                    if (dialog.open) syncControls();
                }
            });
            syncControls();
            content.append(label, actions);
            try {
                paths = await listSavedWorkflows();
                if (!dialog.open) return;
                for (const path of paths) {
                    const option = document.createElement("option");
                    option.value = option.textContent = path;
                    select.append(option);
                }
                syncControls();
            } catch (error) {
                if (!dialog.open) return;
                listFailed = true;
                syncControls();
                const message = document.createElement("p");
                message.setAttribute("role", "status");
                message.textContent = error.message;
                content.append(message);
            }
        }
        // Native LiteGraph BooleanWidget draws at x=15 and width-15.
        // The DOM widget has 4px margin; add 11px internal horizontal padding.
        const nativeInset = 15, domMargin = 4;
        const horizontalPadding = nativeInset - domMargin;
        const box = document.createElement("div");
        box.style.cssText = `display:flex;flex-direction:column;justify-content:center;height:100%;gap:6px;padding-inline:${horizontalPadding}px;box-sizing:border-box;font:${node.innerFontStyle || "12px Inter, sans-serif"}`;
        const row = document.createElement("div");
        row.style.cssText = "display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;width:100%";
        box.append(upload, row);
        const logButton = styleButton(document.createElement("button"));
        const settingsButton = styleButton(document.createElement("button"));
        const refreshButton = styleButton(document.createElement("button"));
        logButton.textContent = "Log";
        settingsButton.textContent = "Settings";
        refreshButton.textContent = "Refresh";
        refreshButton.title = "Reload linked saved workflows and compare the current workflow again";
        for (const button of [settingsButton, refreshButton, logButton]) {
            button.style.cssText += ";min-width:0;height:28px;padding:0";
            if (button !== refreshButton) button.setAttribute("aria-haspopup", "dialog");
            row.append(button);
        }
        // Keep native widgets in their visual order: reference controls,
        // toggle, and a separate, collapsible animation panel.
        // This node has no sockets; avoid reserving an empty socket row.
        node.widgets_start_y = 6;
        function fixedDOMWidget(name, element, height, margin = domMargin) {
            const widget = node.addDOMWidget(name, "cardbooru", element, {
                serialize: false, margin, getMinHeight: height, getMaxHeight: height,
            });
            widget.computeSize = width => [width, height()];
            widget.computeLayoutSize = () => ({
                minWidth: 0, minHeight: height(), maxHeight: height(),
            });
            return widget;
        }
        fixedDOMWidget("cardbooru_watch_controls", box, () => 70);

        function showEye() {
            return node.properties?.[settingsKey]?.showEye !== false;
        }
        function linkEye() {
            return node.properties?.[settingsKey]?.linkEye !== false;
        }
        function activeGraph() {
            const graph = ownerGraph();
            return !!graph && (app.graph?.rootGraph ?? app.graph) === graph;
        }
        // Persist the UI preference as a property, not as an execution input.
        // Existing workflows keep their previous Settings preference.
        const eyeToggle = node.addWidget("toggle", "show_tamagotchi", showEye(), value => {
            const prefs = (node.properties ??= {})[settingsKey] ??= {};
            prefs.showEye = !!value;
            syncEyeVisibility();
            fitSize();
            node.graph?.change?.();
            node.setDirtyCanvas?.(true, true);
        }, {serialize: false});
        eyeToggle.options = {...eyeToggle.options, serialize: false};
        const linkToggle = node.addWidget("toggle", "link_tamagotchi", linkEye(), value => {
            const prefs = (node.properties ??= {})[settingsKey] ??= {};
            prefs.linkEye = !!value;
            syncEyeVisibility();
            fitSize();
            node.graph?.change?.();
            node.setDirtyCanvas?.(true, true);
        }, {serialize: false});
        linkToggle.options = {...linkToggle.options, serialize: false};

        const eyePanel = document.createElement("div");
        eyePanel.style.cssText = `display:flex;align-items:center;justify-content:center;height:100%;padding-inline:${horizontalPadding}px;box-sizing:border-box`;
        eye = createWatchEye(() => linkEye()
            ? !node.flags?.collapsed && activeGraph()
            : floating.isVisible(),
            () => node.bgcolor || globalThis.LiteGraph?.NODE_DEFAULT_BGCOLOR || "#353535",
            () => !linkEye());
        eyePanel.append(eye.element);
        const floating = createFloatingWatchEye(eye.element, eyePanel, activeGraph,
            () => watchCanvasBounds(app.canvas?.canvas));
        // The bezel fills the same width as the toggle. Preserve the 4:3
        // screen, including 18px of frame, 6px external and 8px DOM spacing.
        const eyeHeight = () => showEye() && linkEye() ? Math.ceil(
            Math.max(0, node.size[0] - 2 * nativeInset - 18) * 3 / 4 + 18 + 6 + 2 * domMargin
        ) : 0;
        const eyeWidget = fixedDOMWidget("cardbooru_watch_tamagotchi", eyePanel, eyeHeight);

        function syncEyeVisibility() {
            eyeToggle.value = showEye();
            linkToggle.value = linkEye();
            eyeWidget.hidden = !showEye() || !linkEye();
            floating.setDetached(showEye() && !linkEye());
            eye?.setEnabled(showEye());
            updateEye();
        }
        function setLog(state) {
            watchResult = state;
            updateEye();
            const [background, border] = logColors[state] ?? ["", ""];
            logButton.style.backgroundColor = background;
            logButton.style.borderColor = border;
            const label = {success: "No changes detected", warning: "Changes detected", error: "Critical changes or check failed"};
            logButton.setAttribute("aria-label", label[state] ? "Log · " + label[state] : "Log");
        }
        async function compare(panel, graph = ownerGraph() ?? app.graph) {
            const check = ++comparison;
            const content = panel?.content;
            const saved = node.properties?.[referenceKey];
            if (reading || status || !saved) {
                checking = false;
                setLog(status ? "error" : "idle");
                if (content) content.textContent = reading ? "Reading workflow…" : status || "Choose a workflow PNG or JSON first.";
                return;
            }
            checking = true;
            updateEye();
            if (content) content.textContent = "Comparing workflows…";
            try {
                const snapshot = await resolveSnapshot(saved);
                if (!snapshot) throw new Error("The workflow reference is missing. Select it again.");
                const data = snapshot.format === "prompt" ? (await app.graphToPrompt(graph)).output : graph.serialize();
                if (check !== comparison || saved !== node.properties?.[referenceKey] || (ownerGraph() ?? app.graph) !== graph) {
                    if (content) content.textContent = "A newer comparison or workflow change occurred. Reopen Log to compare.";
                    return;
                }
                const current = workflowSnapshot(data);
                readLiveSampler(current, id => findWatchPath(graph, id).at(-1)?.node);
                if (current.format === "prompt") {
                    const visual = workflowSnapshot(graph.serialize());
                    const canvasNodes = new Map(visual.nodes.map(item => [item.id, item]));
                    for (const item of current.nodes) {
                        const canvasNode = canvasNodes.get(item.id.replaceAll(":", "/"));
                        if (canvasNode?.type !== item.type) continue;
                        item.colors = canvasNode.colors;
                        item.groups = canvasNode.groups;
                        item.imageInput = canvasNode.imageInput;
                    }
                }
                const changes = workflowChanges(snapshot, current, node.properties?.[settingsKey]);
                setLog(changes.some(change => change.severity === "critical") ? "error" : changes.length ? "warning" : "success");
                if (!content) return;
                content.textContent = changes.length
                    ? `${saved.name} · ${changes.length} node(s) changed`
                    : `${saved.name} · No changes detected`;
                function locate(entries, focus) {
                    if (app.graph !== graph) return false;
                    const targets = entries.map(({nodeId, severity}) => ({
                        path: findWatchPath(graph, nodeId), severity,
                    })).filter(target => target.path.length);
                    return showWatchSpotlight(app.canvas, targets, focus);
                }
                let navigated = false;
                function action(label, entries, container) {
                    const button = styleButton(document.createElement("button"));
                    button.textContent = label;
                    button.onclick = () => {
                        navigated = locate(entries, true);
                        if (navigated) panel.dialog.close();
                        else feedback.textContent = "No matching node is available in this canvas view.";
                    };
                    container.append(button);
                }
                const feedback = document.createElement("div");
                feedback.setAttribute("role", "status");
                const available = changes.filter(change => change.nodeId && findWatchPath(graph, change.nodeId).length);
                if (available.length) {
                    panel.dialog.addEventListener("close", () => {
                        if (!navigated) locate(available, false);
                    }, {once: true});
                }
                if (available.length > 1) {
                    const toolbar = document.createElement("div");
                    toolbar.style.margin = "8px 0";
                    action("Highlight all", available, toolbar);
                    content.append(toolbar);
                }
                for (const change of changes) {
                    const entry = document.createElement("div");
                    entry.style.cssText = "display:flex;align-items:flex-start;gap:8px;margin-top:8px;padding-top:8px;border-top:1px solid var(--border-color,#555)";
                    const item = document.createElement("details");
                    item.style.flex = "1";
                    const summary = document.createElement("summary");
                    summary.textContent = change.label;
                    summary.style.color = watchColors[change.severity];
                    const lines = document.createElement("div");
                    lines.textContent = change.lines.join("\n");
                    item.append(summary, lines);
                    entry.append(item);
                    if (change.nodeId) action("Go to node", [change], entry);
                    content.append(entry);
                }
                content.append(feedback);
            } catch (error) {
                if (check === comparison && saved === node.properties?.[referenceKey]) setLog("error");
                if (content) content.textContent = `Could not compare workflows: ${error.message}`;
            } finally {
                if (check === comparison) {
                    checking = false;
                    updateEye();
                }
            }
        }
        logButton.onclick = () => void compare(openPanel("Workflow log"));
        refreshButton.onclick = () => {
            if (reading || !node.properties?.[referenceKey]) return;
            status = "";
            savedReferenceLoad = null;
            void compare();
        };
        settingsButton.onclick = async () => {
            const panel = openPanel("Settings");
            const saved = node.properties?.[referenceKey];
            let reference;
            try {
                reference = await resolveSnapshot(saved);
            } catch (error) {
                panel.content.textContent = `Could not read the reference: ${error.message}`;
            }
            if (!panel.dialog.open) return;
            addWatchSettings(panel, node.properties?.[settingsKey] ?? {}, reference,
                workflowSnapshot((ownerGraph() ?? app.graph).serialize()), value => {
                    (node.properties ??= {})[settingsKey] = {...node.properties[settingsKey], ...value};
                    node.graph?.change?.();
                    void compare();
                }, app.canvas?.constructor?.node_colors ?? globalThis.LGraphCanvas?.node_colors);
        };
        syncEyeVisibility();
        fitSize({initial: true});
        api.addEventListener("execution_start", checkExecutionStart);
        const endHandlers = new Map(executionEndEvents.map(type => [type,
            event => checkExecutionEnd({detail: event.detail, type})]));
        for (const [type, handler] of endHandlers) api.addEventListener(type, handler);
        const removed = node.onRemoved;
        node.onRemoved = function (...args) {
            liveWatchNodes.delete(this);
            cancelReferenceDialog?.();
            api.removeEventListener("execution_start", checkExecutionStart);
            for (const [type, handler] of endHandlers) api.removeEventListener(type, handler);
            floating.destroy();
            eye?.destroy();
            eye = null;
            activeExecutions.clear();
            savedReferenceLoad = null;
            comparison++;
            return removed?.apply(this, args);
        };
        bindNodeTitleHelp(node, {
            title: "Cardbooru · Eye of Sauron",
            label: "Eye of Sauron help",
            experimental: true,
            height: 220,
            rows: [
                ["Automatic checks: ", "The Log indicator updates when execution starts and ends. Refresh or opening Log also runs a manual comparison.", "#8bc8ff"],
                ["Saved workflows: ", "After saving changes (Ctrl+S) to the selected ComfyUI workflow, press Refresh to reload its reference. Uploaded PNG or JSON references stay fixed and are stored locally.", "#91d6a3"],
                ["Checkpoints: ", "Create a fixed reference from the current workflow, including unsaved changes. Checkpoints are stored locally in ComfyUI's user folder. Save the workflow to retain its reference. Overwrite checkpoint replaces the snapshot; Refresh does not.", "#91d6a3"],
                ["Manage cache: ", "View the local reference files and their sizes, reuse a reference, or hold Delete to remove any reference. Saved and exported workflows that use it will need a new reference.", "#91d6a3"],
                ["KSampler / KSampler Advanced seed: ", "Seed changes count in fixed mode, but are ignored with randomize, increment or decrement. Changes to the seed control mode itself are tracked in workflow references.", "#e6ca82"],
            ],
        });
        refreshLabel();
    },
});
