import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { bindHoldToDelete, styleButton } from "./button_style.js";
import { bindStatusLog, closeOnBackdropClick, forwardWidgetWheel, showCenteredDialog } from "./dialog.js";
import { canonicalNodeId } from "./node_ids.js";

const normalize = (text) => text.normalize("NFKC").replaceAll("_", " ").trim().replace(/\s+/g, " ").toLowerCase();
const displayPath = (path) => path.replaceAll("/", "\\");

function drawCardPath({ctx, width, leftPadding = 0, rightPadding = 0}) {
    const left = 2 * (this.constructor.margin ?? 10) + leftPadding;
    const right = width - 2 * (this.constructor.margin ?? 10) - rightPadding;
    const baseline = this.y + this.height * 0.7;
    const label = this.displayName;
    const available = right - left - ctx.measureText(label).width - 10;
    let path = displayPath(this._displayValue ?? this.value ?? "");
    if (ctx.measureText(path).width > available) {
        const suffix = "...";
        const characters = Array.from(path);
        let first = 0;
        let last = characters.length;
        while (first < last) {
            const length = Math.ceil((first + last) / 2);
            const candidate = characters.slice(0, length).join("") + suffix;
            if (ctx.measureText(candidate).width <= available) first = length;
            else last = length - 1;
        }
        path = ctx.measureText(suffix).width <= available ? characters.slice(0, first).join("") + suffix : "";
    }
    ctx.textAlign = "left";
    ctx.fillStyle = this.secondary_text_color;
    ctx.fillText(label, left, baseline);
    ctx.textAlign = "right";
    ctx.fillStyle = this.text_color;
    ctx.fillText(path, right, baseline);
}
// Use Python's Unicode casefold identity consistently, including ß/ss.
const group = (c) => JSON.stringify(c.group_key);
const promptFields = text => {
    const fields = [];
    const stack = [];
    let start = 0, escaped = false;
    const pairs = {")": "(", "]": "[", "}": "{"};
    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        if (escaped) { escaped = false; continue; }
        if (char === "\\") { escaped = true; continue; }
        if ("([{".includes(char)) stack.push(char);
        else if (pairs[char] && stack.at(-1) === pairs[char]) stack.pop();
        if (char === "," && !stack.length) { fields.push(text.slice(start, i)); start = i + 1; }
    }
    fields.push(text.slice(start));
    return fields;
};
const element = (tag, text, parent) => {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (parent) parent.append(el);
    if (tag === "button") styleButton(el);
    return el;
};

const registeredCardTypes = new WeakSet();
const combinedNodeId = "CardbooruPositiveNegative";
let combinedNodeType;

app.registerExtension({
    name: "cardbooru.positive",
    beforeRegisterVueAppNodeDefs(nodeDefs) {
        const original = combinedNodeType?.nodeData;
        if (typeof original?.postProcessSearchScores !== "function") return;
        const index = nodeDefs.findIndex(def => def.name === combinedNodeId);
        if (index === -1) return;

        // ComfyUI ranks name prefixes by usage before comparing their length.
        // Prefer this node among prefix matches while leaving exact matches ahead of it.
        const definition = new original.constructor(nodeDefs[index]);
        const rank = definition.postProcessSearchScores.bind(definition);
        definition.postProcessSearchScores = scores => {
            const ranked = rank(scores);
            return scores[0] === 1 ? [ranked[0], -Infinity, ...ranked.slice(1)] : ranked;
        };
        nodeDefs[index] = definition;
    },
    async beforeRegisterNodeDef(nodeType, nodeData) {
        if (nodeData.name === combinedNodeId) combinedNodeType = nodeType;
        nodeData = {...nodeData, name: canonicalNodeId(nodeData.name)};
        if (!["CardbooruPositive", "CardbooruPositiveNegative"].includes(nodeData.name)) return;
        if (registeredCardTypes.has(nodeType)) return;
        registeredCardTypes.add(nodeType);
        const combined = nodeData.name === "CardbooruPositiveNegative";
        const created = nodeType.prototype.onNodeCreated;
        nodeType.prototype.onNodeCreated = function () {
            const result = created?.apply(this, arguments);
            const node = this;
            const root = node.widgets.find((w) => w.name === "library_root");
            const selected = node.widgets.find((w) => w.name === "card");
            if (typeof selected.drawTruncatingText === "function") selected.drawTruncatingText = drawCardPath;
            const edited = node.widgets.find((w) => w.name === "use_edited_prompt");
            // Keep the serialized input name for existing workflows and API prompts.
            edited.label = "use_edited_positive";
            const prompt = node.widgets.find((w) => w.name === "positive_prompt");
            const copyright = node.widgets.find((w) => w.name === "use_copyright");
            // Change visual order while preserving serialized widget positions.
            const layoutWidgets = node.getLayoutWidgets;
            node.getLayoutWidgets = function () {
                const widgets = [...layoutWidgets.apply(this, arguments)];
                const index = widgets.indexOf(copyright);
                if (index !== -1 && widgets.includes(selected)) {
                    widgets.splice(index, 1);
                    widgets.splice(widgets.indexOf(selected) + 1, 0, copyright);
                }
                return widgets;
            };
            const editors = [{key: "positive", prompt, edited}];
            if (combined) editors.push({
                key: "negative",
                prompt: node.widgets.find((w) => w.name === "negative_prompt"),
                edited: node.widgets.find((w) => w.name === "use_edited_negative"),
            });
            node.properties ||= {};
            for (const editor of editors) editor.editVersion = 0;
            let cards = [], revision = 0, picker = null, disposed = false;
            let currentCard = null;
            const box = element("div");
            forwardWidgetWheel(box, app);
            box.style.cssText = "color:var(--input-text,#eee);padding:10px;box-sizing:border-box;display:flex;flex-direction:column;gap:8px;width:100%;min-width:0;max-width:none;height:100%;font:13px system-ui";
            const controls = element("div", "", box);
            controls.style.cssText = "display:flex;flex-direction:column;gap:6px;flex-shrink:0";
            const topRow = element("div", "", controls);
            const bottomRow = element("div", "", controls);
            for (const row of [topRow, bottomRow]) row.style.cssText = "display:flex;gap:6px;flex-wrap:wrap";
            const open = element("button", "Library", topRow);
            const refresh = element("button", "Refresh", topRow);
            refresh.title = "Reread card metadata from disk and replace local prompt edits";
            const reset = element("button", "↺ Positive", topRow);
            reset.title = "Restore the embedded card prompt";
            const resetNegative = combined ? element("button", "↺ Negative", topRow) : null;
            if (combined) { reset.textContent = "↺ Positive"; resetNegative.title = "Restore the embedded negative, or empty text if absent"; }
            const arrows = element("div", "", topRow);
            arrows.style.cssText = "display:inline-flex;gap:6px;flex-shrink:0";
            const previous = element("button", "◀", arrows);
            previous.title = "Previous variant";
            const next = element("button", "▶", arrows);
            next.title = "Next variant";
            for (const arrow of [previous, next]) arrow.style.cssText += ";width:30px;padding:0";
            const base = element("button", "Base", bottomRow);
            base.title = "Go to the Base variant of this character and series";
            const remove = element("button", "Delete", bottomRow);
            remove.title = "Hold to clear this node's selection and prompts";
            remove.setAttribute("aria-label", "Hold Delete to clear the selection and prompts");
            const log = element("button", "Log", bottomRow);
            const label = element("div", "Select a card", box);
            label.style.cssText = "white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex-shrink:0";
            const previewArea = element("div", "", box);
            previewArea.style.cssText = "flex:1 1 0;min-width:0;min-height:0;display:grid;grid-template:minmax(0,1fr) / minmax(0,1fr);justify-items:center";
            const image = element("img", "", previewArea);
            image.alt = "Card preview";
            image.style.cssText = "width:100%;height:100%;object-fit:contain;object-position:center;display:none";
            const guide = element("a", "Click me · How to use", previewArea);
            guide.href = "https://cardbooru.com/how-to-use";
            guide.target = "_blank";
            guide.rel = "noopener noreferrer";
            const emptyPreviewStyle = "box-sizing:border-box;display:grid;place-items:center;height:100%;max-width:100%;aspect-ratio:5 / 7;border:2px dashed var(--border-color,#666);border-radius:8px;padding:8px;text-align:center;color:inherit";
            guide.style.cssText = emptyPreviewStyle;
            const viewLibrary = element("button", "View library", previewArea);
            viewLibrary.style.cssText = `${emptyPreviewStyle};background:transparent;font:inherit;cursor:pointer`;
            const libraryLog = bindStatusLog(log, "Cardbooru Library Log", styleButton, () => picker?.close());
            const logLabels = {
                idle: "Ready", loading: "Loading", success: "Library loaded",
                warning: "Library warning", error: "Library error",
            };
            const missingRoot = "Set library_root to browse cards.";
            const setLog = (state, message) => libraryLog.set(state, message, logLabels[state]);
            setLog(root.value?.trim() ? "idle" : "error", root.value?.trim() ?
                "Open Library, click Refresh, or drop a PNG from the configured library." : missingRoot);
            const preview = node.addDOMWidget("cardbooru_preview", "cardbooru", box, {
                serialize: false,
                afterResize: () => { preview.width = node.size[0]; },
            });
            preview.computeLayoutSize = () => {
                const width = node.size[0];
                // The canvas overlay uses the widget width before subtracting its margins.
                preview.width = width;
                // Use the space freed by the missing negative socket and toggle for the card.
                const extraImageSpace = combined ? 0 : 44;
                const imageSpace = Math.round(Math.min(440, Math.max(180, width * 0.62))) + extraImageSpace;
                const buttonSpace = controls.offsetHeight || 62;
                return {minWidth: 0, minHeight: buttonSpace + 52 + imageSpace, maxHeight: Infinity};
            };
            // Keep standard serialized multiline editors below the shared preview.
            let compactHeight = Infinity;
            const promptHeight = 88;
            for (const editor of editors) {
                const textarea = editor.prompt.inputEl ?? editor.prompt.element;
                if (textarea?.style) {
                    textarea.style.lineHeight = "1.2";
                    textarea.style.overflowY = "auto";
                }
                editor.prompt.computeLayoutSize = () => {
                    // Cap each editor's share of extra height so the preview grows faster.
                    const extraHeight = Math.max(0, node.size[1] - compactHeight);
                    const growth = Math.floor(extraHeight / (combined ? 6 : 4));
                    return {minWidth: 0, minHeight: promptHeight, maxHeight: promptHeight + growth};
                };
                node.widgets.splice(node.widgets.indexOf(editor.prompt), 1);
                node.widgets.push(editor.prompt);
            }
            node.size = [450, combined ? 460 : 340];
            function fitPreview() {
                const minimum = node.computeSize?.();
                if (minimum && minimum[1] > node.size[1]) node.setSize([node.size[0], minimum[1]]);
            }
            function setPrompt(editor, value) {
                editor.updating = true;
                try {
                    editor.prompt.value = value;
                    if (editor.prompt.inputEl) editor.prompt.inputEl.value = value;
                } finally {
                    editor.updating = false;
                }
            }
            function setEmbeddedPrompt(editor, value) {
                if (editor.key === "positive") delete node.properties.cardbooruCopyrightPrefix;
                setPrompt(editor, value);
            }
            function updateCopyright() {
                const prefix = node.properties.cardbooruCopyrightPrefix;
                let value = prompt.value ?? "";
                let fields = promptFields(value);
                const previousIndex = prefix ? fields.findIndex(field => field.trim() === prefix) : -1;
                if (previousIndex !== -1) fields.splice(previousIndex, 1);
                delete node.properties.cardbooruCopyrightPrefix;

                const tag = currentCard?.series?.trim().toLowerCase();
                if (copyright.value && tag && !fields.some(field => field.trim().toLowerCase() === tag)) {
                    const isCount = field => /^\d+(girls?|boys?|others?)$/i.test(field.trim());
                    const character = promptFields(currentCard.positive).find(field => field.trim() && !isCount(field))?.trim().toLowerCase();
                    let index = fields.findIndex(field => character && field.trim().toLowerCase() === character);
                    if (index === -1) index = fields.findIndex(field => field.trim() && !isCount(field));
                    if (index === -1) index = fields.length - 1;
                    node.properties.cardbooruCopyrightPrefix = tag;
                    fields.splice(index + 1, 0, tag);
                }
                if (previousIndex !== -1 || node.properties.cardbooruCopyrightPrefix) {
                    value = fields.map(field => field.trim()).filter(Boolean).join(", ");
                }
                setPrompt(editors[0], value);
                node.graph?.setDirtyCanvas(true, true);
            }
            const copyrightCallback = copyright.callback;
            copyright.callback = function () {
                copyrightCallback?.apply(this, arguments);
                if (currentCard) updateCopyright();
            };
            for (const editor of editors) {
                const promptCallback = editor.prompt.callback;
                editor.prompt.callback = function () {
                    promptCallback?.apply(this, arguments);
                    if (editor.updating) return;
                    editor.edited.value = true;
                    editor.editVersion++;
                    node.graph?.setDirtyCanvas(true, true);
                };
                const editedCallback = editor.edited.callback;
                editor.edited.callback = function () {
                    editedCallback?.apply(this, arguments);
                    editor.editVersion++;
                    if (!currentCard) return;
                    const drafts = node.properties.cardbooruPromptDrafts ??= {};
                    if (!editor.edited.value) {
                        drafts[editor.key] = {text: editor.prompt.value,
                            prefix: editor.key === "positive" ? node.properties.cardbooruCopyrightPrefix : undefined};
                        setEmbeddedPrompt(editor, currentCard[editor.key] ?? "");
                        if (editor.key === "positive") updateCopyright();
                    } else if (drafts[editor.key]) {
                        const draft = drafts[editor.key];
                        setPrompt(editor, draft.text);
                        if (editor.key === "positive") {
                            node.properties.cardbooruCopyrightPrefix = draft.prefix;
                            updateCopyright();
                        }
                    }
                    node.graph?.setDirtyCanvas(true, true);
                };
            }
            function resetEditor(editor) {
                if (!currentCard) return;
                editor.editVersion++;
                delete node.properties.cardbooruPromptDrafts?.[editor.key];
                setEmbeddedPrompt(editor, currentCard[editor.key] ?? "");
                if (editor.key === "positive") updateCopyright();
                node.graph?.setDirtyCanvas(true, true);
            }
            reset.onclick = () => resetEditor(editors[0]);
            if (resetNegative) resetNegative.onclick = () => resetEditor(editors[1]);
            const query = (extra = {}) => new URLSearchParams({root: root.value || "", ...extra});
            const cardImage = (path, options = {}) => api.apiURL(`/cardbooru/thumbnail?${query({card: path, ...options})}`);
            async function request(path, options) {
                const response = await api.fetchApi(path, options);
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || `Error ${response.status}`);
                return data;
            }
            function clear() {
                cancelDeleteHold();
                cards = [];
                currentCard = null;
                image.removeAttribute("src"); image.style.display = "none";
                const hasLibrary = Boolean(root.value?.trim());
                guide.style.display = hasLibrary ? "none" : "grid";
                viewLibrary.style.display = hasLibrary ? "grid" : "none";
                label.textContent = "Select a card";
                label.removeAttribute("title");
                previous.disabled = next.disabled = true;
                base.disabled = true;
                remove.disabled = !selected.value;
            }
            function deleteSelection() {
                if (remove.disabled) return;
                revision++;
                picker?.close();
                libraryLog.close();
                selected.value = "";
                delete node.properties.cardbooruPromptSource;
                delete node.properties.cardbooruPromptDrafts;
                node.properties.cardbooruSelectionCleared = true;
                for (const editor of editors) {
                    editor.editVersion++;
                    setEmbeddedPrompt(editor, "");
                }
                clear();
                if (libraryLog.state === "loading") setLog("idle", "Selection cleared. Open Library or drop a PNG to choose another card.");
                node.graph?.setDirtyCanvas(true, true);
            }
            const cancelDeleteHold = bindHoldToDelete(remove, deleteSelection);
            function choose(c, reloadPrompts = false, versions = null, path = c.path) {
                cancelDeleteHold();
                const source = node.properties.cardbooruPromptSource;
                const sameSource = source?.root === (root.value || "") && source?.card === c.path;
                for (const editor of editors) {
                    if (versions && versions[editor.key] !== editor.editVersion) continue;
                    if (reloadPrompts || !sameSource || !editor.edited.value) {
                        if (reloadPrompts || !sameSource) delete node.properties.cardbooruPromptDrafts?.[editor.key];
                        setEmbeddedPrompt(editor, c[editor.key] ?? "");
                    }
                }
                node.properties.cardbooruPromptSource = {root: root.value || "", card: c.path};
                currentCard = c;
                updateCopyright();
                selected.value = path;
                node.properties.cardbooruSelectionCleared = false;
                label.textContent = `${c.character} / ${c.variant || "No variant"} / ${c.series}`;
                label.title = label.textContent;
                image.src = cardImage(path, {full: "1"}); image.style.display = "block";
                remove.disabled = false;
                guide.style.display = "none";
                viewLibrary.style.display = "none";
                const count = cards.filter((other) => group(other) === group(c)).length;
                previous.disabled = next.disabled = count < 2;
                base.disabled = !cards.some((other) => group(other) === group(c) && other.is_base && other.path !== c.path);
                node.graph?.setDirtyCanvas(true, true);
            }
            async function load({reloadPrompts = false} = {}) {
                const ticket = ++revision;
                const versions = Object.fromEntries(editors.map(e => [e.key, e.editVersion]));
                clear();
                fitPreview();
                if (!root.value?.trim()) {
                    setLog("error", missingRoot);
                    return false;
                }
                setLog("loading", "Loading library…");
                try {
                    const data = await request(`/cardbooru/library?${query(reloadPrompts ? {refresh: "1"} : {})}`, {cache: "no-store"});
                    if (disposed || ticket !== revision) return false;
                    cards = data.cards;
                    let current = cards.find((c) => c.path === selected.value || c.copies.includes(selected.value));
                    if (!current && !node.properties.cardbooruSelectionCleared) {
                        current = cards.find((c) => c.path === data.initial_card);
                        // The catalog already sorts by series, character and variant priority.
                        if (!current && !selected.value) current = cards[0];
                    }
                    if (current) {
                        const path = current.copies.includes(selected.value) ? selected.value : current.path;
                        choose(current, reloadPrompts, versions, path);
                    }
                    const issues = [...data.issues];
                    if (!current && selected.value) issues.push("The saved selection is no longer available.");
                    if (!cards.length) issues.push("No usable cards were found.");
                    const summary = `${cards.length} ${cards.length === 1 ? "card" : "cards"} · ${data.root}`;
                    const state = !cards.length ? "error" : issues.length ? "warning" : "success";
                    setLog(state, [summary, ...issues].join("\n"));
                    return true;
                } catch (error) {
                    if (!disposed && ticket === revision) setLog("error", error.message);
                    return false;
                }
            }
            function showPicker(byPath = false) {
                picker?.close();
                libraryLog.close();
                const dialog = picker = element("dialog");
                const palette = node.getColorOption?.();
                dialog.style.cssText = "width:min(900px,90vw);height:80vh;background:#202020;color:#eee;border:1px solid #666;border-radius:3px;padding:18px";
                const defaultGray = (!node.color || node.color === "#333") &&
                    (!node.bgcolor || node.bgcolor === "#353535");
                dialog.style.backgroundColor = palette?.bgcolor ?? (defaultGray ? "#353535" : "#202020");
                if (byPath) dialog.style.cssText += ";width:min(540px,85vw);height:auto;max-height:60vh";
                dialog.setAttribute("aria-label", byPath ? "Choose a card by path" : "Cardbooru Library");
                closeOnBackdropClick(dialog);
                const toolbar = element("div", "", dialog);
                toolbar.style.cssText = "display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:10px";
                const close = element("button", "Close", toolbar);
                close.onclick = () => dialog.close();
                const activeFields = new Set();
                const filters = byPath ? [] : ["Character", "Variant", "Series"].map(label => ({
                    key: label.toLowerCase(), button: element("button", label, toolbar),
                }));
                const searchBox = element("div", "", toolbar);
                searchBox.style.cssText = `display:flex;align-items:center;gap:8px;min-width:0;flex:1 1 ${byPath ? "0" : "180px"}`;
                const search = element("input", "", searchBox);
                search.style.cssText = "box-sizing:border-box;flex:1;min-width:0;height:28px;padding:4px 9px;background:var(--comfy-input-bg,#262626);color:var(--input-text,#eee);border:1px solid var(--border-color,#666);border-radius:4px;font:inherit;font-size:13px";
                search.style.borderColor = dialog.style.borderColor;
                search.style.outlineColor = "#999";
                const clearSearch = element("button", "\u{1F5D1}\uFE0E", searchBox);
                clearSearch.style.cssText += ";flex:0 0 28px;width:28px;height:28px;display:grid;place-items:center;padding:0;font:16px/1 system-ui";
                clearSearch.title = "Clear search";
                clearSearch.setAttribute("aria-label", clearSearch.title);
                clearSearch.onclick = () => {
                    search.value = "";
                    search.focus();
                    render();
                };
                function updateSearchControls() {
                    const selectedFields = filters.filter(({key}) => activeFields.has(key)).map(({key}) => key);
                    search.placeholder = byPath ? "Filter by folder or filename" :
                        selectedFields.length ? `Search by ${selectedFields.join(" / ")}` : "Search character, variant, or series";
                    search.setAttribute("aria-label", search.placeholder);
                    for (const {key, button} of filters) button.setAttribute("aria-pressed", String(activeFields.has(key)));
                }
                for (const {key, button} of filters) {
                    button.onclick = () => {
                        if (!activeFields.delete(key)) activeFields.add(key);
                        updateSearchControls();
                        render();
                    };
                }
                updateSearchControls();
                const grid = element("div", "", dialog);
                grid.style.cssText = "display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px";
                if (byPath) grid.style.cssText = "display:grid;grid-template-columns:minmax(0,1fr);gap:4px;max-height:calc(60vh - 64px);overflow:auto";
                const paths = byPath ? cards.flatMap((card) => card.copies.map((path) => ({
                    card, path, label: displayPath(path),
                }))).sort((a, b) => a.label.localeCompare(b.label, undefined, {numeric: true})) : [];
                let matches = [];
                function selectPath({card, path}) {
                    choose(card, false, null, path);
                    node.graph?.incrementVersion?.();
                    dialog.close();
                }
                function render() {
                    grid.replaceChildren();
                    clearSearch.disabled = !search.value;
                    clearSearch.style.backgroundColor = clearSearch.disabled ? "" : "#422b2d";
                    clearSearch.style.borderColor = clearSearch.disabled ? "" : "#956267";
                    const term = normalize(search.value);
                    if (byPath) {
                        matches = paths.filter(({path}) => normalize(path).includes(term.replaceAll("\\", "/")));
                        for (const entry of matches) {
                            const button = element("button", entry.label, grid);
                            button.style.cssText += ";text-align:left;white-space:normal;overflow-wrap:anywhere";
                            button.onclick = () => selectPath(entry);
                        }
                        if (!matches.length) element("p", "No matching cards found.", grid);
                        return;
                    }
                    const fields = [...activeFields];
                    const found = cards.filter((c) => fields.length ?
                        fields.some(field => normalize(c[field]).includes(term)) :
                        normalize(`${c.character} ${c.variant} ${c.series}`).includes(term));
                    for (const c of found) {
                        const button = element("button");
                        button.style.cssText = "padding:8px 8px 3px;min-width:0;display:flex;flex-direction:column;text-align:center";
                        styleButton(button, true);
                        grid.append(button);
                        const img = element("img", "", button);
                        img.loading = "lazy"; img.src = cardImage(c.path); img.alt = c.character;
                        img.style.cssText = "width:100%;height:170px;flex-shrink:0;object-fit:contain";
                        const name = element("span", c.character, button);
                        name.style.cssText = "padding:5px 0 4px;font-size:13px;font-weight:600;line-height:1.25;white-space:normal;overflow-wrap:anywhere";
                        const divider = "border-top:1px solid color-mix(in srgb,currentColor 18%,transparent);padding:4px 0;line-height:1.25";
                        const variant = element("span", c.variant || "No variant", button);
                        variant.style.cssText = `${divider};font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`;
                        variant.title = variant.textContent;
                        const series = element("span", c.series, button);
                        series.style.cssText = `${divider};padding:6px 0 3px;flex:1 0 auto;display:grid;align-content:center;font-size:11px;white-space:normal;overflow-wrap:anywhere`;
                        button.onclick = () => { choose(c); dialog.close(); };
                    }
                    if (!found.length) element("p", "No matching cards found.", grid);
                }
                search.oninput = render;
                search.onkeydown = (event) => {
                    if (!byPath || event.isComposing || event.key !== "Enter" || !matches.length) return;
                    event.preventDefault();
                    selectPath(matches[0]);
                };
                dialog.onclose = () => { dialog.remove(); if (picker === dialog) picker = null; };
                document.body.append(dialog); render(); showCenteredDialog(dialog); search.focus();
            }
            async function openLibrary() {
                if (await load()) showPicker();
            }
            open.onclick = viewLibrary.onclick = openLibrary;
            const cardClick = selected.onClick;
            selected.onClick = async function (event) {
                if (event?.e?.shiftKey && cardClick) return cardClick.apply(this, arguments);
                if (await load()) showPicker(true);
            };
            refresh.onclick = () => load({reloadPrompts: true});
            function cycle(delta) {
                const current = currentCard;
                if (!current) return;
                const variants = cards.filter((c) => group(c) === group(current));
                choose(variants[(variants.indexOf(current) + delta + variants.length) % variants.length]);
            }
            previous.onclick = () => cycle(-1); next.onclick = () => cycle(1);
            base.onclick = () => {
                if (!currentCard) return;
                const target = cards.find((c) => group(c) === group(currentCard) && c.is_base);
                if (target && target.path !== currentCard.path) choose(target);
            };
            const rootCallback = root.callback;
            root.callback = function () {
                rootCallback?.apply(this, arguments);
                node.properties.cardbooruSelectionCleared = false;
                picker?.close();
                libraryLog.close();
                load();
            };
            const cardCallback = selected.callback;
            selected.callback = function () { cardCallback?.apply(this, arguments); load(); };
            box.addEventListener("dragover", (event) => { event.preventDefault(); event.stopPropagation(); });
            box.addEventListener("drop", async (event) => {
                event.preventDefault(); event.stopPropagation();
                const file = event.dataTransfer.files[0];
                if (!file) return;
                const rootAtDrop = root.value;
                if (!await load() || disposed || root.value !== rootAtDrop) return;
                const ticket = revision;
                try {
                    const data = await request(`/cardbooru/match?${query({name: file.name})}`, {
                        method: "POST", headers: {"Content-Type": "application/octet-stream"}, body: file
                    });
                    if (!disposed && ticket === revision) choose(data.card);
                } catch (error) {
                    if (!disposed && ticket === revision) {
                        setLog(cards.length ? "warning" : "error", `${libraryLog.message}\n${error.message}`);
                    }
                }
            });
            const serialize = node.onSerialize;
            node.onSerialize = function (info) {
                serialize?.apply(this, arguments);
                info.cardbooruCopyrightWidget = true;
            };
            const configured = node.onConfigure;
            node.onConfigure = function (info) {
                configured?.apply(this, arguments);
                const values = info?.widgets_values;
                if (values && !info.cardbooruCopyrightWidget) {
                    // Older workflows saved values before the copyright toggle was added.
                    const index = node.widgets.indexOf(copyright);
                    copyright.value = false;
                    for (let i = index + 1; i < node.widgets.length; i++) {
                        const widget = node.widgets[i];
                        if (widget === preview || values[i - 1] === undefined) continue;
                        const editor = editors.find((entry) => entry.prompt === widget);
                        if (editor) setPrompt(editor, values[i - 1]);
                        else widget.value = values[i - 1];
                    }
                }
                load();
            };
            const removed = node.onRemoved;
            node.onRemoved = function () { disposed = true; revision++; cancelDeleteHold(); picker?.close(); libraryLog.close(); removed?.apply(this, arguments); };
            clear();
            fitPreview();
            compactHeight = node.size[1];
            return result;
        };
    },
});
