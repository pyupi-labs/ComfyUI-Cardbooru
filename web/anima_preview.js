import { app } from "../../scripts/app.js";
import { styleButton } from "./button_style.js";
import { closeOnBackdropClick, showCenteredDialog } from "./dialog.js";
import { canonicalNodeId } from "./node_ids.js";

const characterColors = {
    "#702B59": ["#702B59", "#934472", "#5D2048", "#AC5A88"],
    "#234874": ["#234874", "#35699A", "#193654", "#4E7DA6"],
    "#493660": ["#493660", "#685080", "#352644", "#806493"],
    "#635238": ["#635238", "#84704B", "#4D402C", "#9B8056"],
};

function previewPalette(blocks) {
    let positive = false, negative = false;
    for (const block of blocks) {
        if (!block.source_text?.trim()) continue;
        if (block.source_polarity === "positive") { positive = true; continue; }
        if (block.source_polarity === "negative") { negative = true; continue; }
        const name = (block.label || "").trim();
        // Combined Cardbooru node titles do not identify the prompt's purpose.
        if (/\bpositive\b/i.test(name) && /\bnegative\b/i.test(name)) continue;
        positive ||= /^positive\b/i.test(name);
        negative ||= /^negative\b/i.test(name);
    }
    return positive === negative ? "simple" : negative ? "negative" : "positive";
}

function blockColor(text, index, label = "", palette = "simple", polarity) {
    const name = label.trim();
    const positive = /\bpositive\b/i.test(name);
    const negative = /\bnegative\b/i.test(name);
    if (polarity === "negative") return "#553333";
    const namedNegative = /^negative\b/i.test(name) && !positive;
    const counts = namedNegative && !polarity ? [] : [...text.matchAll(/(?:^|,)\s*(\d+)(girl|boy|other)s?\s*(?=,|$)/gi)];
    const kinds = new Set(counts.map(match => match[2].toLowerCase()));
    if (kinds.size > 1 || counts.some(match => Number(match[1]) > 1) || counts.length > 1) return "#635238";
    if (kinds.has("girl")) return "#702B59";
    if (kinds.has("boy")) return "#234874";
    if (kinds.has("other")) return "#493660";
    if (palette === "negative" && index === 0) return "#70474B";
    if (palette === "negative" && namedNegative) return "#553333";
    if (palette === "positive") {
        if (index === 0) return "#695522";
        if (/^positive\b/i.test(name) && !negative) return "#335533";
    }
    return ["#515151", "#5D5145", "#525B60"][index % 3];
}

function renderBlocks(surface, legend, text, blocks) {
    surface.replaceChildren();
    legend.replaceChildren();
    surface.onmouseleave = legend.onmouseleave = null;
    const valid = Array.isArray(blocks) && blocks.every(block => typeof block?.text === "string") &&
        blocks.map(block => block.text).join("") === text;
    if (!valid) { surface.textContent = text; return; }
    const palette = previewPalette(blocks);
    const groups = new Map();
    const characterOccurrences = new Map();
    let activeGroup = null;
    const highlight = group => {
        if (activeGroup === group) return;
        if (activeGroup) {
            for (const part of activeGroup.spans) {
                part.style.backgroundColor = "";
                part.style.textShadow = "";
            }
            activeGroup.label.style.backgroundColor = "";
            activeGroup.label.style.borderColor = "transparent";
            activeGroup.label.style.textShadow = "";
        }
        activeGroup = group;
        if (group) {
            for (const part of group.spans) {
                part.style.backgroundColor = group.color;
            }
            group.label.style.backgroundColor = group.color;
            group.label.style.borderColor = group.color;
        }
    };
    // Keep the current block active over wrapped-line gaps; clear on exit.
    surface.onmouseleave = () => highlight(null);
    legend.onmouseleave = () => highlight(null);
    for (const block of blocks) {
        const span = document.createElement("span");
        span.textContent = block.text;
        if (block.source_text?.trim()) {
            const id = block.source_id;
            if (!groups.has(id)) {
                const label = document.createElement("span");
                label.textContent = block.label || `String block ${groups.size + 1}`;
                label.style.cssText = "padding:3px 7px;border:1px solid transparent;border-radius:3px;color:#eee;font:12px/1.3 system-ui";
                let color = blockColor(block.source_text, groups.size, block.label, palette, block.source_polarity);
                const variants = characterColors[color];
                if (variants) {
                    const occurrence = characterOccurrences.get(color) ?? 0;
                    characterOccurrences.set(color, occurrence + 1);
                    color = variants[occurrence % variants.length];
                }
                const group = {color, spans: [], label};
                groups.set(id, group);
                label.addEventListener("mouseenter", () => highlight(group));
                legend.append(label);
            }
            const group = groups.get(id);
            group.spans.push(span);
            span.style.cssText = "padding:.1em 0;box-decoration-break:clone;-webkit-box-decoration-break:clone";
            span.addEventListener("mouseenter", () => highlight(group));
        }
        surface.append(span);
    }
}

const registeredPreviewTypes = new WeakSet();

function compactConcatenate(node) {
    for (const widget of node.widgets ?? []) {
        if (!/^string_[a-d]$/.test(widget.name) || widget.element?.tagName !== "TEXTAREA") continue;
        widget.options = {...widget.options, getMinHeight: () => 28};
    }
    // This runs on creation, before ComfyUI restores a saved workflow's node size.
    const minimum = node.computeSize?.();
    if (minimum && node.size) node.setSize([node.size[0], minimum[1]]);
}

app.registerExtension({
    name: "cardbooru.animaPreview",
    async beforeRegisterNodeDef(nodeType, nodeData) {
        nodeData = {...nodeData, name: canonicalNodeId(nodeData.name)};
        const cleanPreview = ["CardbooruConcatenateClean", "CardbooruConcatenateCleanAdvanced"].includes(nodeData.name);
        const imageLoader = nodeData.name === "CardbooruLoadImagePrompts";
        const concatenate = /^CardbooruConcatenate(?:Clean(?:Advanced)?|Anima3(?:Advanced)?|X[34])$/.test(nodeData.name);
        const hasPreview = cleanPreview || imageLoader || nodeData.name === "CardbooruConcatenateAnima3Advanced";
        if (!concatenate && !hasPreview) return;
        if (registeredPreviewTypes.has(nodeType)) return;
        registeredPreviewTypes.add(nodeType);
        const created = nodeType.prototype.onNodeCreated;
        nodeType.prototype.onNodeCreated = function () {
            const result = created?.apply(this, arguments);
            if (!hasPreview) {
                compactConcatenate(this);
                return result;
            }
            let latestText = null, latestBlocks = [], dialog = null, output = null, note = null, surface = null, legend = null;
            const update = () => {
                if (!output) return;
                output.value = latestText ?? "";
                if (surface) renderBlocks(surface, legend, latestText ?? "", latestBlocks);
                note.textContent = latestText === null
                    ? "No executed output yet. Run the workflow to capture the final text."
                    : "Exact output from the last execution of this node (before text encoding). Run again after changing prompts, images, or options.";
            };
            const openPreview = () => {
                if (dialog) { dialog.focus(); return; }
                dialog = document.createElement("dialog");
                if (cleanPreview) closeOnBackdropClick(dialog);
                dialog.style.cssText = "width:min(900px,90vw);height:75vh;padding:18px;background:#292929;color:#eee;border:1px solid #8a8a8a;border-radius:12px;box-sizing:border-box";
                const title = document.createElement("h3");
                title.textContent = imageLoader ? "Final prompts · Last execution" : "Final prompt · Last execution";
                note = document.createElement("p");
                output = document.createElement("textarea");
                output.readOnly = true;
                output.setAttribute("aria-label", "Final prompt from last execution");
                output.style.cssText = "width:100%;height:65%;box-sizing:border-box;resize:none;font:14px monospace";
                if (cleanPreview) {
                    output.hidden = true;
                    surface = document.createElement("div");
                    surface.setAttribute("role", "textbox");
                    surface.setAttribute("aria-readonly", "true");
                    surface.setAttribute("aria-label", "Final prompt. Hover over text to highlight its source block.");
                    surface.tabIndex = 0;
                    surface.style.cssText = "width:100%;flex:1;min-height:0;box-sizing:border-box;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;padding:8px;border:1px solid #888;background:#333;color:#eee;font:14px/1.2 monospace";
                }
                const close = document.createElement("button");
                close.textContent = "Close";
                styleButton(close);
                close.onclick = () => dialog.close();
                if (surface) {
                    dialog.style.cssText += ";display:flex;flex-direction:column;gap:0";
                    title.style.margin = "0 0 8px";
                    note.style.margin = "0 0 10px";
                    legend = document.createElement("div");
                    legend.setAttribute("aria-label", "Prompt source blocks");
                    legend.style.cssText = "display:flex;flex-wrap:wrap;gap:4px;min-height:28px;max-height:20%;overflow:auto;padding-top:8px;flex-shrink:0";
                    const footer = document.createElement("div");
                    footer.style.cssText = "display:flex;justify-content:flex-start;gap:8px;padding-top:12px;flex-shrink:0";
                    const copy = document.createElement("button");
                    copy.textContent = "Copy";
                    styleButton(copy);
                    copy.style.marginRight = "8px";
                    copy.onclick = async () => {
                        try { await navigator.clipboard.writeText(latestText ?? ""); copy.textContent = "Copied"; }
                        catch { copy.textContent = "Select text to copy"; }
                    };
                    footer.append(copy, close);
                    dialog.append(title, note, surface, output, legend, footer);
                } else dialog.append(title, note, output, close);
                dialog.onclose = () => { dialog.remove(); dialog = output = note = surface = legend = null; };
                document.body.append(dialog);
                update(); showCenteredDialog(dialog);
            };
            if (imageLoader) {
                // The loader renders its own compact Preview button beside Refresh.
                this.cardbooruOpenPromptPreview = openPreview;
                this.cardbooruClearPromptPreview = () => { latestText = null; update(); };
            } else {
                const button = this.addWidget("button", "Preview", null, openPreview);
                button.options = {...button.options, serialize: false};
            }
            const executed = this.onExecuted;
            this.onExecuted = function (message) {
                executed?.apply(this, arguments);
                if (Array.isArray(message?.text) && typeof message.text[0] === "string") {
                    latestText = message.text[0];
                    latestBlocks = Array.isArray(message.blocks?.[0]) ? message.blocks[0] : [];
                    update();
                }
                if (imageLoader && message?.image?.[0] === this.widgets.find(w => w.name === "image")?.value &&
                    typeof message?.positive?.[0] === "string" && typeof message?.negative?.[0] === "string") {
                    latestText = `Positive:\n${message.positive[0]}\n\nNegative:\n${message.negative[0]}`;
                    update();
                }
            };
            const configured = this.onConfigure;
            this.onConfigure = function () {
                latestText = null;
                latestBlocks = [];
                update();
                configured?.apply(this, arguments);
            };
            const removed = this.onRemoved;
            this.onRemoved = function () { dialog?.close(); removed?.apply(this, arguments); };
            if (concatenate) compactConcatenate(this);
            return result;
        };
    },
});
