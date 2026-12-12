import { app } from "../../scripts/app.js";

const registeredSelectorTypes = new WeakSet();

function toggleSelectorHelp(node, event) {
    if (node.cardbooruCloseSelectorHelp) {
        node.cardbooruCloseSelectorHelp();
        return;
    }
    const popup = document.createElement("div");
    popup.setAttribute("role", "dialog");
    popup.setAttribute("aria-label", "Image Selector help");
    popup.tabIndex = -1;
    const width = Math.min(600, window.innerWidth - 24);
    const left = Math.max(12, Math.min(event.clientX + 16, window.innerWidth - width - 12));
    const top = Math.max(12, Math.min(event.clientY, window.innerHeight - 300));
    popup.style.cssText = `position:fixed;left:${left}px;top:${top}px;width:${width}px;height:180px;min-width:240px;min-height:100px;box-sizing:border-box;overflow:hidden;padding:10px;background:var(--comfy-menu-bg,#222);color:var(--fg-color,#eee);border:medium solid var(--border-color,#666);border-radius:10px;font:12px/1.5em monospace;z-index:1000;white-space:normal;transform-origin:0 0`;
    const content = document.createElement("div");
    content.style.cssText = "height:100%;overflow:auto;scrollbar-width:thin;scrollbar-color:var(--fg-color,#ddd) var(--bg-color,#222);padding-right:14px;box-sizing:border-box";
    popup.append(content);
    const heading = document.createElement("strong");
    heading.textContent = "Cardbooru · Image Selector";
    content.append(heading);
    for (const [label, text, color] of [
        ["Example: ", "Generation → Hires Fix → Detailer", "#e6ca82"],
        ["save_all = false: ", "send only the last available stage.", "#e6ca82"],
        ["save_all = true: ", "send all available stages.", "#91d6a3"],
        ["Save with: ", "Save Image Extended (recommended) or your preferred save node.", "#8bc8ff"],
    ]) {
        const paragraph = document.createElement("p");
        paragraph.style.margin = "8px 0 0";
        const emphasis = document.createElement("strong");
        emphasis.textContent = label;
        emphasis.style.color = color;
        const description = document.createElement("span");
        description.textContent = text;
        paragraph.append(emphasis, description);
        content.append(paragraph);
    }
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "×";
    close.setAttribute("aria-label", "Close help");
    close.style.cssText = "position:absolute;right:0;top:0;padding:5px;border:0;background:transparent;color:#ed7098;font:bold 22px/1 monospace;cursor:pointer";
    popup.append(close);
    const listeners = new AbortController();
    node.cardbooruCloseSelectorHelp = () => {
        listeners.abort();
        popup.remove();
        delete node.cardbooruCloseSelectorHelp;
        delete node.cardbooruPositionSelectorHelp;
    };
    close.addEventListener("click", () => node.cardbooruCloseSelectorHelp?.(), {signal: listeners.signal});
    document.addEventListener("keydown", event => {
        if (event.key === "Escape") node.cardbooruCloseSelectorHelp?.();
    }, {signal: listeners.signal});
    // Match Save Image Extended's solid triangular resize corner, keeping the
    // content scrollbar inside the panel rather than resizing with CSS chrome.
    const resize = document.createElement("div");
    resize.style.cssText = "position:absolute;bottom:0;right:0;width:0;height:0;cursor:se-resize;border-top:10px solid transparent;border-left:10px solid transparent;border-bottom:10px solid var(--border-color,#666);border-right:10px solid var(--border-color,#666)";
    popup.append(resize);
    let resizing;
    let popupScale = 1;
    resize.addEventListener("mousedown", event => {
        event.preventDefault();
        event.stopPropagation();
        resizing = {x: event.clientX, y: event.clientY, width: popup.offsetWidth, height: popup.offsetHeight};
    }, {signal: listeners.signal});
    document.addEventListener("mousemove", event => {
        if (!resizing) return;
        popup.style.width = `${Math.max(240, resizing.width + (event.clientX - resizing.x) / popupScale)}px`;
        popup.style.height = `${Math.max(100, resizing.height + (event.clientY - resizing.y) / popupScale)}px`;
    }, {signal: listeners.signal});
    document.addEventListener("mouseup", () => { resizing = undefined; }, {signal: listeners.signal});
    // Stay attached to the node while the canvas pans or zooms.
    node.cardbooruPositionSelectorHelp = ctx => {
        const rect = ctx.canvas.getBoundingClientRect();
        const matrix = ctx.getTransform();
        const sx = rect.width / ctx.canvas.width;
        const sy = rect.height / ctx.canvas.height;
        const x = node.size[0] + 10;
        const y = -32;
        popupScale = Math.max(0.01, Math.abs(matrix.a * sx));
        popup.style.left = `${rect.left + (matrix.a * x + matrix.c * y + matrix.e) * sx}px`;
        popup.style.top = `${rect.top + (matrix.b * x + matrix.d * y + matrix.f) * sy}px`;
        popup.style.transform = `matrix(${matrix.a * sx},${matrix.b * sy},${matrix.c * sx},${matrix.d * sy},0,0)`;
    };
    for (const name of ["pointerdown", "mousedown", "wheel"]) {
        popup.addEventListener(name, event => event.stopPropagation(), {signal: listeners.signal});
    }
    document.body.append(popup);
    popup.focus();
    node.setDirtyCanvas?.(true, true);
}

// Keep socket positions stable, including holes between connected stages.
// Only trailing empty sockets are removed; one spare is always available.
export function syncImageInputs(node) {
    const inputs = (node.inputs ?? []).filter(input => /^image_[1-9]\d*$/.test(input.name));
    let lastConnected = -1;
    inputs.forEach((input, index) => {
        if (input.link != null) lastConnected = index;
    });
    const count = Math.max(1, lastConnected + 2);
    while (inputs.length > count) node.removeInput(node.inputs.indexOf(inputs.pop()));
    while (inputs.length < count) {
        node.addInput(`image_${inputs.length + 1}`, "IMAGE");
        inputs.push(node.inputs[node.inputs.length - 1]);
    }
    for (let index = 0; index < inputs.length; index++) {
        inputs[index].name = `image_${index + 1}`;
        inputs[index].type = "IMAGE";
    }
    node.setDirtyCanvas?.(true, true);
}

app.registerExtension({
    name: "Cardbooru.ImageSelector",
    beforeRegisterNodeDef(nodeType, nodeData) {
        if (nodeData.name !== "CardbooruImageSelector") return;
        if (registeredSelectorTypes.has(nodeType)) return;
        registeredSelectorTypes.add(nodeType);
        const draw = nodeType.prototype.onDrawForeground;
        nodeType.prototype.onDrawForeground = function (ctx) {
            const result = draw?.apply(this, arguments);
            if (this.flags?.collapsed) return result;
            this.cardbooruPositionSelectorHelp?.(ctx);
            ctx.save();
            ctx.translate(this.size[0] - 20, -20);
            ctx.scale(14 / 32, 14 / 32);
            ctx.strokeStyle = "rgba(255,255,255,0.3)";
            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            ctx.lineWidth = 2.4;
            ctx.font = "bold 36px monospace";
            ctx.fillStyle = "orange";
            ctx.textAlign = "left";
            ctx.textBaseline = "alphabetic";
            ctx.fillText("?", 0, 24);
            ctx.restore();
            return result;
        };
        const mouseDown = nodeType.prototype.onMouseDown;
        nodeType.prototype.onMouseDown = function (event, position) {
            if (!this.flags?.collapsed && position && position[0] >= this.size[0] - 30 &&
                position[0] <= this.size[0] - 4 && position[1] >= -28 && position[1] <= -2) {
                toggleSelectorHelp(this, event);
                return true;
            }
            return mouseDown?.apply(this, arguments);
        };
        const removed = nodeType.prototype.onRemoved;
        nodeType.prototype.onRemoved = function () {
            this.cardbooruCloseSelectorHelp?.();
            return removed?.apply(this, arguments);
        };
        for (const hook of ["onNodeCreated", "onConfigure", "onConnectionsChange"]) {
            const original = nodeType.prototype[hook];
            nodeType.prototype[hook] = function () {
                const result = original?.apply(this, arguments);
                if (!this._cardbooruSelectorSyncing) {
                    this._cardbooruSelectorSyncing = true;
                    try { syncImageInputs(this); }
                    finally { this._cardbooruSelectorSyncing = false; }
                }
                return result;
            };
        }
    },
});
