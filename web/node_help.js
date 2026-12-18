function toggleNodeTitleHelp(node, event, {title, label, rows, height = 180}) {
    if (node.cardbooruCloseTitleHelp) {
        node.cardbooruCloseTitleHelp();
        return;
    }
    const popup = document.createElement("div");
    popup.setAttribute("role", "dialog");
    popup.setAttribute("aria-label", label);
    popup.tabIndex = -1;
    const width = Math.min(600, window.innerWidth - 24);
    const left = Math.max(12, Math.min(event.clientX + 16, window.innerWidth - width - 12));
    const top = Math.max(12, Math.min(event.clientY, window.innerHeight - 300));
    popup.style.cssText = `position:fixed;left:${left}px;top:${top}px;width:${width}px;height:${height}px;min-width:240px;min-height:100px;box-sizing:border-box;display:flex;flex-direction:column;overflow:hidden;padding:8px 10px 16px;background:var(--comfy-menu-bg,#222);color:var(--fg-color,#eee);border:medium solid var(--border-color,#666);border-radius:10px;font:12px/1.5em monospace;z-index:1000;white-space:normal;transform-origin:0 0`;
    const header = document.createElement("div");
    header.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:10px;flex:0 0 auto;margin-bottom:6px";
    const heading = document.createElement("strong");
    heading.textContent = title;
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "×";
    close.setAttribute("aria-label", "Close help");
    close.style.cssText = "display:inline-flex;align-items:center;justify-content:center;flex:0 0 22px;height:22px;padding:0;border:0;background:transparent;color:#ed7098;font:bold 22px/1 monospace;cursor:pointer";
    header.append(heading, close);
    const content = document.createElement("div");
    content.style.cssText = "flex:1 1 auto;min-height:0;overflow:auto;scrollbar-width:thin;scrollbar-color:var(--fg-color,#ddd) var(--bg-color,#222);padding-right:10px;box-sizing:border-box";
    popup.append(header, content);
    for (const [label, text, color] of rows) {
        const paragraph = document.createElement("p");
        paragraph.style.margin = content.children.length ? "8px 0 0" : "0";
        const emphasis = document.createElement("strong");
        emphasis.textContent = label;
        emphasis.style.color = color;
        const description = document.createElement("span");
        description.textContent = text;
        paragraph.append(emphasis, description);
        content.append(paragraph);
    }
    const listeners = new AbortController();
    node.cardbooruCloseTitleHelp = () => {
        listeners.abort();
        popup.remove();
        delete node.cardbooruCloseTitleHelp;
        delete node.cardbooruPositionTitleHelp;
    };
    close.addEventListener("click", () => node.cardbooruCloseTitleHelp?.(), {signal: listeners.signal});
    document.addEventListener("keydown", event => {
        if (event.key === "Escape") node.cardbooruCloseTitleHelp?.();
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
    node.cardbooruPositionTitleHelp = ctx => {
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

export function bindNodeTitleHelp(target, options) {
    // The beta badge is opt-in so other nodes keep their existing title controls.
    let betaTooltip;
    let betaListeners;
    function hideBeta() {
        betaListeners?.abort();
        betaListeners = undefined;
        betaTooltip?.remove();
        betaTooltip = undefined;
    }
    function showBeta(event) {
        if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;
        if (!betaTooltip) {
            betaTooltip = document.createElement("div");
            betaTooltip.setAttribute("role", "tooltip");
            betaTooltip.style.cssText = "position:fixed;z-index:1000;width:max-content;max-width:min(260px,calc(100vw - 24px));box-sizing:border-box;padding:8px 10px;border:1px solid var(--border-color,#777);border-radius:6px;background:var(--comfy-menu-bg,#242424);color:var(--fg-color,#eee);font:12px/1.5 sans-serif;box-shadow:0 4px 14px #0006;pointer-events:none";
            const heading = document.createElement("strong");
            heading.style.color = "orange";
            heading.textContent = "Beta";
            const message = document.createElement("div");
            message.textContent = "This is an experimental feature. Behavior may change and some workflow changes may not be detected.";
            betaTooltip.append(heading, message);
            document.body.append(betaTooltip);
            betaListeners = new AbortController();
            document.addEventListener("pointerdown", hideBeta, {signal: betaListeners.signal});
            window.addEventListener?.("blur", hideBeta, {signal: betaListeners.signal});
        }
        const {width, height} = betaTooltip.getBoundingClientRect();
        betaTooltip.style.left = `${Math.max(8, Math.min(event.clientX + 12, window.innerWidth - width - 8))}px`;
        betaTooltip.style.top = `${Math.max(8, event.clientY + height + 14 > window.innerHeight ? event.clientY - height - 12 : event.clientY + 14)}px`;
    }
    if (options.experimental) {
        const mouseMove = target.onMouseMove;
        target.onMouseMove = function (event, position) {
            if (!this.flags?.collapsed && position && position[0] >= this.size[0] - 50 &&
                position[0] <= this.size[0] - 31 && position[1] >= -28 && position[1] <= -2) {
                showBeta(event);
            } else hideBeta();
            return mouseMove?.apply(this, arguments);
        };
        const mouseLeave = target.onMouseLeave;
        target.onMouseLeave = function () {
            hideBeta();
            return mouseLeave?.apply(this, arguments);
        };
    }
    const draw = target.onDrawForeground;
    target.onDrawForeground = function (ctx) {
        const result = draw?.apply(this, arguments);
        if (this.flags?.collapsed) {
            hideBeta();
            return result;
        }
        this.cardbooruPositionTitleHelp?.(ctx);
        if (options.experimental) {
            // A small laboratory flask, in the same orange and height as the help icon.
            ctx.save();
            ctx.translate(this.size[0] - 44, -21);
            ctx.strokeStyle = "orange";
            ctx.lineWidth = 1.4;
            ctx.lineJoin = "round";
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(4, 1);
            ctx.lineTo(9, 1);
            ctx.lineTo(8, 1);
            ctx.lineTo(8, 6);
            ctx.lineTo(12, 12);
            ctx.lineTo(11, 14);
            ctx.lineTo(2, 14);
            ctx.lineTo(1, 12);
            ctx.lineTo(5, 6);
            ctx.lineTo(5, 1);
            ctx.moveTo(3.2, 10);
            ctx.lineTo(9.8, 10);
            ctx.stroke();
            ctx.restore();
        }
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
    const mouseDown = target.onMouseDown;
    target.onMouseDown = function (event, position) {
        hideBeta();
        if (!this.flags?.collapsed && position && position[0] >= this.size[0] - 30 &&
            position[0] <= this.size[0] - 4 && position[1] >= -28 && position[1] <= -2) {
            toggleNodeTitleHelp(this, event, options);
            return true;
        }
        return mouseDown?.apply(this, arguments);
    };
    const removed = target.onRemoved;
    target.onRemoved = function () {
        hideBeta();
        this.cardbooruCloseTitleHelp?.();
        return removed?.apply(this, arguments);
    };
}
