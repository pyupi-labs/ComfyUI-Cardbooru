import { app } from "../../scripts/app.js";
import { styleButton } from "./button_style.js";
import { closeOnBackdropClick, showCenteredDialog } from "./dialog.js";

const presetGroups = [
    ["Speed", "#8bc8ff", [[768, 1024], [576, 1024]]],
    ["Good", "#91d6a3", [[1024, 1024], [832, 1248], [768, 1280], [720, 1280]]],
    ["Okay", "#e6ca82", [[864, 1152], [896, 1120], [768, 1344], [896, 1344], [1152, 1152]]],
    ["Heavy", "#f4a385", [[864, 1536], [1024, 1536], [1280, 1280], [1152, 1536]]],
];

const aspectRatios = ["1:1", "2:3", "3:4", "3:5", "4:5", "5:7", "5:8", "7:9", "4:7", "9:16", "9:19", "9:21", "9:32",
    "3:2", "4:3", "5:3", "5:4", "7:5", "8:5", "9:7", "7:4", "16:9", "19:9", "21:9", "32:9"];
const aspectNames = ["Square", "Classic Portrait", "Portrait", "Tall Portrait", "Photo Portrait", "Print Portrait", "Tall Portrait", "Portrait", "Tall Portrait", "Vertical Widescreen", "Tall Mobile", "Ultrawide Portrait", "Super Ultrawide Portrait",
    "Classic Landscape", "Standard Landscape", "Wide Landscape", "Photo Landscape", "Print Landscape", "Widescreen", "Landscape", "Wide Landscape", "Widescreen", "Ultrawide", "Ultrawide", "Super Ultrawide"];
const aspectLabel = value => value === "Custom" ? value : `${value} (${aspectNames[aspectRatios.indexOf(value)]})`;
const aspectKey = label => label.split(" ")[0];
const aspectValue = label => {
    const [width, height] = label.split(":").map(Number);
    return width / height;
};
// Allow only the discrepancy introduced by rounding both dimensions to pixels.
const matchesAspect = (width, height, value, quantum = 1) =>
    Number.isFinite(value) && value > 0 && Math.abs(width - height * value) <= quantum * (1 + value) / 2 + 1e-6;

function referenceDimensions(key) {
    const value = aspectValue(key);
    const candidates = presetGroups.flatMap(([, , sizes]) => sizes.flatMap(([width, height]) =>
        [[width, height], [height, width]])).filter(([width, height]) => width / height === value);
    candidates.sort((a, b) => a[0] * a[1] - b[0] * b[1]);
    if (candidates.length) return candidates[0];
    // Practical references, not official Anima buckets: exact ratio, multiples
    // of 32, and at most approximately 1 MP. Existing presets take priority.
    const [width, height] = key.split(":").map(Number);
    const unit = Math.max(32, Math.floor(Math.sqrt(1_000_000 / (width * height)) / 32) * 32);
    return [width * unit, height * unit];
}

function ratio(width, height) {
    if (width === 768 && height === 1344) return "≈9:16";
    let a = width;
    let b = height;
    while (b) [a, b] = [b, a % b];
    return `${width / a}:${height / a}`;
}

function openPresets(applyDimensions, currentDimensions) {
    const dialog = document.createElement("dialog");
    closeOnBackdropClick(dialog);
    dialog.setAttribute("aria-label", "Image size presets");
    dialog.style.cssText = "width:min(480px,90vw);max-height:85vh;overflow:auto;padding:16px;background:#292929;color:#eee;border:1px solid #666;border-radius:10px";
    const heading = document.createElement("h3");
    heading.textContent = "Image size presets";
    heading.style.marginTop = "0";
    const note = document.createElement("p");
    note.textContent = "Select a first-pass size. The 1.25× size is shown for reference.";
    dialog.append(heading, note);
    const rows = [];
    dialog.refreshPresetSelection = () => {
        const [currentWidth, currentHeight] = currentDimensions();
        for (const {button, width, height, color, text} of rows) {
            const active = width === currentWidth && height === currentHeight;
            button.setAttribute("aria-pressed", String(active));
            button.style.backgroundColor = active ? `${color}22` : "";
            button.style.borderColor = active ? color : "";
            button.style.color = active ? color : "";
            button.style.fontWeight = active ? "600" : "";
            button.textContent = active ? `\u2713 ${text}` : text;
        }
    };

    for (const [name, color, presets] of presetGroups) {
        const group = document.createElement("h4");
        group.textContent = name;
        group.style.cssText = `color:${color};margin:12px 0 4px`;
        dialog.append(group);
        for (const [width, height] of presets) {
            const button = document.createElement("button");
            styleButton(button);
            button.style.cssText += ";display:block;width:100%;margin:2px 0;text-align:left;font:13px monospace;white-space:normal";
            const mp = (width * height / 1_000_000).toFixed(2);
            button.textContent = `${ratio(width, height)} · ${width}×${height} → ${width * 1.25}×${height * 1.25} · ${mp} MP`;
            rows.push({button, width, height, color, text: button.textContent});
            button.onclick = () => {
                applyDimensions(width, height);
                dialog.close();
            };
            dialog.append(button);
        }
    }

    const close = document.createElement("button");
    styleButton(close);
    close.textContent = "Close";
    close.style.marginTop = "12px";
    close.onclick = () => dialog.close();
    dialog.append(close);
    dialog.refreshPresetSelection();
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    showCenteredDialog(dialog);
    return dialog;
}

const registeredImageSizeTypes = new WeakSet();

app.registerExtension({
    name: "Cardbooru.ImageSize",
    beforeRegisterNodeDef(nodeType, nodeData) {
        if (nodeData.name !== "CardbooruImageSize") return;
        if (registeredImageSizeTypes.has(nodeType)) return;
        registeredImageSizeTypes.add(nodeType);
        const created = nodeType.prototype.onNodeCreated;
        nodeType.prototype.onNodeCreated = function () {
            const result = created?.apply(this, arguments);
            const width = this.widgets.find(widget => widget.name === "width");
            const height = this.widgets.find(widget => widget.name === "height");
            const useImage = this.widgets.find(widget => widget.name === "use_image_size");
            let readingImage = false;
            const manualMode = () => { if (useImage && !readingImage) useImage.value = false; };
            let aspectRatio = width.value / height.value;
            let scaling = false;
            this.properties ||= {};
            const divisor = this.addWidget("combo", "divisible_by", "32", (value) => {
                divisor.value = String(value);
                this.properties.cardbooru_divisible_by = Number(value);
                const quantum = Number(value);
                scaling = true;
                try {
                    applyDimensions(...[width.value, height.value].map(size => Math.max(quantum,
                        Math.min(16384, Math.round(size / quantum) * quantum))));
                } finally { scaling = false; }
                megapixel.value = roundedMegapixels();
            }, {values: ["8", "16", "32", "64"], serialize: false});
            divisor.options = {...divisor.options, serialize: false};
            const roundedMegapixels = () => Math.round(width.value * height.value / 100_000) / 10;
            const syncMegapixels = () => {
                if (scaling) return;
                const detected = aspectRatios.find(label => matchesAspect(width.value, height.value, aspectValue(label)));
                aspectRatio = detected ? aspectValue(detected) : width.value / height.value;
                resolution.value = aspectLabel(detected ?? "Custom");
                this.properties.cardbooru_aspect_ratio = aspectRatio;
                megapixel.value = roundedMegapixels();
                this.setDirtyCanvas(true, true);
            };
            // This is an editor control: width and height remain the saved API inputs.
            // Keep it after those inputs so older workflow widget values still match.
            const megapixel = this.addWidget("number", "megapixel", roundedMegapixels(), (value) => {
                const requested = Number(value);
                if (!Number.isFinite(requested) || !(aspectRatio > 0)) {
                    syncMegapixels();
                    return;
                }
                const target = Math.max(0.1, Math.min(268.4, Math.round(requested * 10) / 10));
                let newWidth = Math.sqrt(target * 1_000_000 * aspectRatio);
                let newHeight = Math.sqrt(target * 1_000_000 / aspectRatio);
                const limit = Math.min(1, 16384 / Math.max(newWidth, newHeight));
                const quantum = Number(divisor.value);
                newWidth = Math.max(quantum, Math.min(16384, Math.round(newWidth * limit / quantum) * quantum));
                newHeight = Math.max(quantum, Math.min(16384, Math.round(newHeight * limit / quantum) * quantum));
                scaling = true;
                try {
                    applyDimensions(newWidth, newHeight);
                } finally {
                    scaling = false;
                }
                megapixel.value = roundedMegapixels();
                this.setDirtyCanvas(true, true);
            }, {min: 0.1, max: 268.4, step: 1, precision: 1, round: 0.1, serialize: false});
            megapixel.options = {...megapixel.options, serialize: false};
            const resolution = this.addWidget("combo", "aspect_ratio", "Custom", (value) => {
                const key = aspectKey(value);
                resolution.value = aspectLabel(key);
                if (key === "Custom") {
                    aspectRatio = width.value / height.value;
                } else if (aspectRatios.includes(key)) {
                    aspectRatio = aspectValue(key);
                    applyDimensions(...referenceDimensions(key));
                }
                this.properties.cardbooru_aspect_ratio = aspectRatio;
                this.setDirtyCanvas(true, true);
            }, {values: ["Custom", ...aspectRatios.map(aspectLabel)], serialize: false});
            resolution.options = {...resolution.options, serialize: false};
            // Reorder the layout only; serialized width/height keep their old indices.
            const layoutWidgets = this.getLayoutWidgets;
            this.getLayoutWidgets = function () {
                const widgets = [...(layoutWidgets?.apply(this, arguments) ?? this.widgets)];
                const rest = widgets.filter(widget => widget !== megapixel && widget !== resolution && widget !== divisor);
                rest.splice(rest.indexOf(width), 0, megapixel);
                rest.splice(rest.indexOf(height) + 1, 0, resolution);
                rest.splice(rest.indexOf(resolution) + 1, 0, divisor);
                return rest;
            };
            for (const widget of [width, height]) {
                const callback = widget.callback;
                widget.callback = function () {
                    const response = callback?.apply(this, arguments);
                    manualMode();
                    syncMegapixels();
                    return response;
                };
            }
            const configured = this.onConfigure;
            this.onConfigure = function () {
                const response = configured?.apply(this, arguments);
                const savedAspect = this.properties.cardbooru_aspect_ratio;
                const savedDivisor = this.properties.cardbooru_divisible_by;
                if ([8, 16, 32, 64].includes(savedDivisor)) divisor.value = String(savedDivisor);
                syncMegapixels();
                if (matchesAspect(width.value, height.value, savedAspect, Number(divisor.value))) {
                    aspectRatio = savedAspect;
                    this.properties.cardbooru_aspect_ratio = savedAspect;
                    resolution.value = aspectLabel(aspectRatios.find(label => Math.abs(aspectValue(label) - savedAspect) < 1e-10) ?? "Custom");
                }
                return response;
            };
            let dialog;
            const applyDimensions = (newWidth, newHeight) => {
                width.value = newWidth;
                height.value = newHeight;
                width.callback?.(newWidth);
                height.callback?.(newHeight);
                dialog?.refreshPresetSelection();
                this.setDirtyCanvas(true, true);
            };
            const presets = this.addWidget("button", "Presets", null, () => {
                if (!dialog?.open) dialog = openPresets(applyDimensions, () => [width.value, height.value]);
            });
            const swap = this.addWidget("button", "Swap Resolution", null, () => {
                aspectRatio = 1 / aspectRatio;
                scaling = true;
                try { applyDimensions(height.value, width.value); }
                finally { scaling = false; }
                this.properties.cardbooru_aspect_ratio = aspectRatio;
                resolution.value = aspectLabel(aspectRatios.find(label => Math.abs(aspectValue(label) - aspectRatio) < 1e-10) ?? "Custom");
            });
            const executed = this.onExecuted;
            this.onExecuted = function (message) {
                const response = executed?.apply(this, arguments);
                const dimensions = message.image_size;
                if (useImage?.value && Array.isArray(dimensions) && dimensions.length === 2 &&
                    dimensions.every(value => Number.isInteger(value) && value > 0)) {
                    readingImage = true;
                    try { applyDimensions(...dimensions); }
                    finally { readingImage = false; }
                }
                return response;
            };
            presets.options = {...presets.options, serialize: false};
            swap.options = {...swap.options, serialize: false};
            syncMegapixels();
            const removed = this.onRemoved;
            this.onRemoved = function () {
                if (dialog?.open) dialog.close();
                return removed?.apply(this, arguments);
            };
            return result;
        };
    },
});
