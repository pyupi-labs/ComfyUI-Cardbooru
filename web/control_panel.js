import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { closeOnBackdropClick, showCenteredDialog } from "./dialog.js";
import { styleButton } from "./button_style.js";

const identityRequests = new Map();
const modelTooltipStyle = "position:fixed;inset:auto;margin:0;padding:10px 12px;max-width:min(320px,80vw);box-sizing:border-box;white-space:pre-line;background:#242424;color:#eee;border:1px solid #777;border-radius:6px;font:12px/1.6 sans-serif;box-shadow:0 4px 14px #0006";

function infoTooltip(dialog, icon, text) {
    let popup;
    const show = () => {
        if (!popup) {
            popup = document.createElement("div");
            popup.setAttribute("popover", "manual");
            popup.setAttribute("role", "tooltip");
            popup.textContent = text;
            popup.style.cssText = modelTooltipStyle;
            dialog.append(popup);
        }
        if (!popup.showPopover) return;
        if (!popup.matches(':popover-open')) popup.showPopover({source: icon});
        const anchor = icon.getBoundingClientRect();
        const box = popup.getBoundingClientRect();
        const left = anchor.right + box.width + 8 <= window.innerWidth
            ? anchor.right + 8 : anchor.left - box.width - 8;
        popup.style.left = `${Math.max(8, Math.min(left, window.innerWidth - box.width - 8))}px`;
        popup.style.top = `${Math.max(8, Math.min(anchor.top + (anchor.bottom - anchor.top - box.height) / 2, window.innerHeight - box.height - 8))}px`;
    };
    const hide = () => {
        if (popup?.matches(':popover-open')) popup.hidePopover();
    };
    icon.onmouseenter = show;
    icon.onmouseleave = hide;
    icon.onfocus = show;
    icon.onblur = hide;
    icon.onclick = hide;
    icon.dispose = () => popup?.remove();
}
function identifyModel(filename) {
    const cached = identityRequests.get(filename);
    if (cached && cached.expires > Date.now()) return cached.promise;
    const promise = api.fetchApi(`/cardbooru/model-info?filename=${encodeURIComponent(filename)}`)
        .then(response => {
            if (!response.ok) throw new Error('Model information is unavailable.');
            return response.json();
        });
    identityRequests.set(filename, {promise, expires: Date.now() + 60000});
    return promise;
}

function modelInfoIcon() {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const [name, value] of Object.entries({width: "18", height: "18", viewBox: "0 0 16 16", "aria-hidden": "true", focusable: "false"})) svg.setAttribute(name, value);
    svg.style.cssText = "display:block;pointer-events:none";
    const frame = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    for (const [name, value] of Object.entries({x: "1", y: "1", width: "14", height: "14", rx: "1.4", fill: "none", stroke: "currentColor", "stroke-width": "1.3"})) frame.setAttribute(name, value);
    const letter = document.createElementNS("http://www.w3.org/2000/svg", "path");
    for (const [name, value] of Object.entries({d: "M8 3v1.5 M5.8 7H8v5 M5.8 12h4.4", fill: "none", stroke: "#fff", "stroke-width": "1.8"})) letter.setAttribute(name, value);
    svg.append(frame, letter);
    return svg;
}

function presetStatusIcon(available) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const [name, value] of Object.entries({width: "18", height: "18", viewBox: "0 0 18 18", "aria-hidden": "true"})) svg.setAttribute(name, value);
    svg.style.cssText = "display:block;pointer-events:none";
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    for (const [name, value] of Object.entries({
        d: available ? "M9 1.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15 M5 9l2.5 2.5L13 6"
            : "M9 2L1.5 15.5h15L9 2z M9 6.5v4 M9 12.5v1",
        fill: "none", stroke: "currentColor", "stroke-width": "1.5", "stroke-linecap": "round", "stroke-linejoin": "round",
    })) path.setAttribute(name, value);
    svg.append(path);
    return svg;
}

function presetButton(dialog, model, settings) {
    const available = Object.keys(settings).length > 0;
    const details = available ? Object.entries(settings).map(([name, [steps, cfg]]) => `${name}: ${steps} steps / CFG ${cfg}`).join('\n')
        : "No presets available.\nSet steps and CFG manually.";
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-label", `${model.name}: ${details}`);
    button.setAttribute("aria-expanded", "false");
    button.style.cssText = `color:${available ? '#91d6a3' : '#e0b454'};background:transparent;border:0;padding:5px;cursor:pointer;flex-shrink:0;border-radius:3px`;
    button.append(presetStatusIcon(available));
    let popup;
    let pinned = false;
    button.dispose = () => popup?.remove();
    const show = () => {
        if (!popup) {
            popup = document.createElement("div");
            popup.setAttribute("popover", "auto");
            popup.setAttribute("role", "region");
            popup.setAttribute("aria-label", `Presets for ${model.name}`);
            popup.textContent = details;
            popup.style.cssText = modelTooltipStyle;
            popup.addEventListener("toggle", event => {
                button.setAttribute("aria-expanded", String(event.newState === 'open'));
                if (event.newState === 'closed') pinned = false;
            });
            dialog.append(popup);
        }
        if (!popup.showPopover) return;
        if (!popup.matches(':popover-open')) popup.showPopover({source: button});
        const anchor = button.getBoundingClientRect();
        const box = popup.getBoundingClientRect();
        popup.style.left = `${Math.max(8, Math.min(anchor.right - box.width, window.innerWidth - box.width - 8))}px`;
        popup.style.top = `${Math.max(8, anchor.bottom + box.height + 6 > window.innerHeight ? anchor.top - box.height - 6 : anchor.bottom + 6)}px`;
        button.setAttribute("aria-expanded", "true");
    };
    const hide = () => {
        if (!pinned && popup?.matches(':popover-open')) {
            popup.hidePopover();
            button.setAttribute("aria-expanded", "false");
        }
    };
    button.onmouseenter = show;
    button.onmouseleave = hide;
    button.onfocus = show;
    button.onblur = hide;
    button.onclick = () => { pinned = true; show(); };
    return button;
}

function openModelHelp(models, presets, filename) {
    const dialog = document.createElement("dialog");
    dialog.setAttribute("aria-label", "Supported model presets");
    dialog.style.cssText = "width:min(800px,94vw);max-height:85vh;padding:16px;background:#292929;color:#eee;border:1px solid #777;border-radius:10px";
    closeOnBackdropClick(dialog);
    const heading = document.createElement("h3");
    heading.textContent = "Supported models";
    heading.style.margin = "0 0 8px";
    const note = document.createElement("p");
    note.textContent = "Check: available presets. Warning: no presets. The info button opens Civitai.";
    note.style.cssText = "font-size:12px;line-height:1.4;color:#bbb;margin:0 0 8px";
    const status = document.createElement("p");
    status.style.cssText = "font-size:12px;line-height:1.4;margin:0 0 10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis";
    const list = document.createElement("ul");
    list.style.cssText = "list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:5px;max-height:50vh;overflow-y:auto";
    const search = document.createElement("input");
    search.type = "search";
    search.placeholder = "Search models or filenames...";
    search.setAttribute("aria-label", "Search supported models");
    search.style.cssText = "display:block;width:100%;box-sizing:border-box;padding:7px 9px;margin:0 0 10px;background:#222;color:#eee;border:1px solid #666;border-radius:5px;font:13px sans-serif";
    const empty = document.createElement("p");
    empty.textContent = "No matching models.";
    empty.style.cssText = "font-size:12px;color:#bbb;margin:10px 0";
    empty.hidden = true;
    const rows = [];
    const addRow = model => {
        const row = document.createElement("li");
        row.style.cssText = "padding:8px 10px;border:1px solid #555;border-radius:6px;display:flex;gap:10px;align-items:center";
        const body = document.createElement("div");
        body.style.cssText = "flex:1;min-width:0";
        const firstLine = document.createElement("div");
        firstLine.style.cssText = "display:flex;min-width:0;line-height:1.4";
        const title = document.createElement("strong");
        title.textContent = model.name;
        title.title = model.name;
        title.style.cssText = "font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:1";
        const file = document.createElement("code");
        file.textContent = model.filename;
        file.title = model.filename;
        file.style.cssText = "display:block;font-size:11px;line-height:1.4;color:#aaa;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0";
        const presetFile = model.preset_filename === undefined ? model.filename : model.preset_filename;
        const presetInfo = presetButton(dialog, model, presets[presetFile] ?? {});
        const info = document.createElement(model.url ? "a" : "span");
        info.append(modelInfoIcon());
        if (model.url) info.href = model.url;
        info.target = "_blank";
        info.rel = "noopener noreferrer";
        info.setAttribute("aria-label", model.url ? `View ${model.name} on Civitai` : "No Civitai information available");
        if (!model.url) info.tabIndex = 0;
        infoTooltip(dialog, info, model.url ? "View on Civitai" : "No Civitai information available");
        info.style.cssText = "color:#aaa;text-decoration:none;flex-shrink:0;padding:5px;display:block;border-radius:3px";
        info.addEventListener("mouseenter", () => { info.style.color = "#fff"; });
        info.addEventListener("mouseleave", () => { info.style.color = "#aaa"; });
        firstLine.append(title);
        body.append(firstLine, file);
        row.append(body, presetInfo, info);
        list.append(row);
        rows.push({model, row});
        return row;
    };
    for (const model of [...models].sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true, sensitivity: "base"}))) {
        addRow(model);
    }
    search.oninput = () => {
        const terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        let matches = 0;
        for (const {model, row} of rows) {
            const text = `${model.name} ${model.filename} ${model.local_filename ?? ''}`.toLowerCase();
            const visible = terms.every(term => text.includes(term));
            row.hidden = !visible;
            row.style.display = visible ? "flex" : "none";
            if (visible) matches++;
        }
        empty.hidden = matches !== 0;
    };
    let detected;
    dialog.updateConnectedModel = (connected, identity, pending = false) => {
        if (detected) {
            detected.children[1].dispose();
            detected.children[2].dispose();
            detected.remove();
            rows.splice(rows.findIndex(entry => entry.row === detected), 1);
            detected = undefined;
        }
        const current = models.find(model => model.filename === (identity?.preset_filename ?? connected));
        if (identity && !current) {
            detected = addRow({...identity, local_filename: connected});
            rows.sort((a, b) => a.model.name.localeCompare(b.model.name, undefined, {numeric: true, sensitivity: "base"}));
            list.replaceChildren(...rows.map(entry => entry.row));
        }
        status.textContent = current ? `Connected: ${current.name}` : identity
            ? `Connected: ${identity.name}${identity.unavailable ? ' · Identification unavailable; set steps and CFG manually.' : ''}`
            : pending ? "Identifying model by SHA256… The first scan can take a moment." : connected
            ? `No automatic preset for ${connected}. Set steps and CFG manually.`
            : "Connect a Load Diffusion Model node to identify its model.";
        status.title = status.textContent;
        for (const {model, row} of rows) {
            const active = current ? model.filename === current.filename : row === detected;
            row.style.borderColor = active ? "#91d6a3" : "#555";
            row.style.backgroundColor = active ? "#91d6a314" : "";
            if (active) row.setAttribute("aria-current", "true");
            else row.removeAttribute("aria-current");
        }
        search.oninput();
    };
    const close = document.createElement("button");
    styleButton(close);
    close.textContent = "Close";
    close.style.marginTop = "14px";
    close.onclick = () => dialog.close();
    dialog.append(heading, note, status, search, list, empty, close);
    dialog.onclose = () => dialog.remove();
    dialog.updateConnectedModel(filename);
    document.body.append(dialog);
    showCenteredDialog(dialog);
    search.focus();
    return dialog;
}

function modelHelpHit(node, position) {
    return !node.flags?.collapsed && position && position[0] >= node.size[0] - 30 &&
        position[0] <= node.size[0] - 4 && position[1] >= -28 && position[1] <= -2;
}

function connectedModelFile(node) {
    const modelSlot = node.inputs?.findIndex(input => input.name === "model") ?? -1;
    if (modelSlot < 0) return;

    let source = node.getInputNode(modelSlot);
    const visited = new Set();
    while (source?.type === "Reroute" && !visited.has(source)) {
        visited.add(source);
        source = source.getInputNode(0);
    }
    if (source?.comfyClass !== "UNETLoader" && source?.type !== "UNETLoader") return;
    const filename = source.widgets?.find(widget => widget.name === "unet_name")?.value;
    return typeof filename === "string" ? filename : undefined;
}

function connectedFilename(node) {
    return connectedModelFile(node)?.split(/[\\/]/).pop().toLowerCase();
}

const registeredControlTypes = new WeakSet();

app.registerExtension({
    name: "Cardbooru.ControlPanel",
    beforeRegisterNodeDef(nodeType, nodeData) {
        if (nodeData.name !== "CardbooruControlPanel") return;
        if (registeredControlTypes.has(nodeType)) return;
        registeredControlTypes.add(nodeType);
        const presets = nodeData.input?.required?.preset?.[1]?.cardbooru_presets ?? {};
        const models = nodeData.input?.required?.preset?.[1]?.cardbooru_models ?? [];
        const draw = nodeType.prototype.onDrawForeground;
        nodeType.prototype.onDrawForeground = function (ctx) {
            const response = draw?.apply(this, arguments);
            if (this.flags?.collapsed) return response;
            ctx.save();
            ctx.translate(this.size[0] - 20, -20);
            ctx.scale(14 / 32, 14 / 32);
            ctx.font = "bold 36px monospace";
            ctx.textAlign = "left";
            ctx.textBaseline = "alphabetic";
            ctx.fillStyle = "orange";
            ctx.fillText("?", 0, 24);
            ctx.restore();
            return response;
        };
        const mouseDown = nodeType.prototype.onMouseDown;
        nodeType.prototype.onMouseDown = function (event, position) {
            if (modelHelpHit(this, position)) {
                this.cardbooruOpenModelHelp?.();
                return true;
            }
            return mouseDown?.apply(this, arguments);
        };
        const created = nodeType.prototype.onNodeCreated;
        nodeType.prototype.onNodeCreated = function () {
            const result = created?.apply(this, arguments);
            const preset = this.widgets.find(widget => widget.name === "preset");
            const steps = this.widgets.find(widget => widget.name === "steps");
            const cfg = this.widgets.find(widget => widget.name === "cfg");
            let dialog;
            let shownFilename;
            let requestedFile;
            let identity;
            let pending = false;
            let requestNumber = 0;
            const resolveModel = file => {
                const number = ++requestNumber;
                requestedFile = file;
                identity = undefined;
                pending = !!file && !presets[file.split(/[\\/]/).pop().toLowerCase()];
                if (!pending) return;
                identifyModel(file).then(result => {
                    if (number !== requestNumber) return;
                    identity = result;
                    pending = false;
                    refresh();
                }).catch(() => {
                    if (number !== requestNumber) return;
                    identity = {name: file.split(/[\\/]/).pop(), filename: file.split(/[\\/]/).pop(), unavailable: true};
                    pending = false;
                    refresh();
                });
            };
            this.cardbooruOpenModelHelp = () => {
                if (dialog?.open) { dialog.focus(); return; }
                const file = connectedModelFile(this);
                if (file !== requestedFile || (identity?.unavailable && !pending)) resolveModel(file);
                dialog = openModelHelp(models, presets, connectedFilename(this));
                dialog.updateConnectedModel(connectedFilename(this), identity, pending);
            };
            let previousFilename;
            let previousPreset;
            let restoreValues = false;
            preset.options.values = ["Recommend"];

            const configured = this.onConfigure;
            this.onConfigure = function (info) {
                const response = configured?.apply(this, arguments);
                const savedPreset = info?.widgets_values?.[0];
                const retiredPersonal = savedPreset === "Personal" || savedPreset === "Turbo Personal";
                if (retiredPersonal) preset.value = "Recommend";
                if (savedPreset === "Manual" || savedPreset === "Minimum") preset.value = "Recommend";
                restoreValues = !retiredPersonal && Number.isFinite(info?.widgets_values?.[2]) &&
                    Number.isFinite(info?.widgets_values?.[3]);
                previousFilename = previousPreset = undefined;
                return response;
            };

            const refresh = () => {
                const filename = connectedFilename(this);
                const file = connectedModelFile(this);
                if (file !== requestedFile) resolveModel(file);
                const displayKey = `${file}|${identity?.name}|${identity?.url}|${pending}`;
                if (dialog?.open && displayKey !== shownFilename) {
                    dialog.updateConnectedModel(filename, identity, pending);
                    shownFilename = displayKey;
                }
                const resolvedFilename = identity?.preset_filename ?? filename;
                const modelPresets = presets[resolvedFilename];
                if (!filename) { previousFilename = undefined; return; }

                const modelKey = `${file}|${resolvedFilename}`;
                const modelChanged = modelKey !== previousFilename;
                const available = Object.keys(modelPresets ?? { Recommend: null, Maximum: null });
                const invalidPreset = !available.includes(preset.value);
                if (modelChanged) preset.options.values = available;
                if (invalidPreset) {
                    preset.value = "Recommend";
                }
                if (modelChanged || preset.value !== previousPreset) {
                    const values = modelPresets?.[preset.value];
                    if (values && (!restoreValues || invalidPreset)) {
                        [steps.value, cfg.value] = values;
                    }
                    this.setDirtyCanvas(true, true);
                }
                if (!pending) restoreValues = false;
                previousFilename = modelKey;
                previousPreset = preset.value;
            };

            // Loader widget changes do not emit a connection event on this node.
            let timer;
            const start = () => {
                if (timer === undefined) timer = setInterval(refresh, 200);
            };
            const added = this.onAdded;
            this.onAdded = function () {
                const response = added?.apply(this, arguments);
                start();
                return response;
            };
            const removed = this.onRemoved;
            this.onRemoved = function () {
                ++requestNumber;
                requestedFile = undefined;
                pending = false;
                dialog?.close();
                clearInterval(timer);
                timer = undefined;
                return removed?.apply(this, arguments);
            };
            if (this.graph) start();
            return result;
        };
    },
});
