let clearSpotlight;
export const watchColors = {warning: "#f2c46d", critical: "#ff727b"};

export function findWatchPath(root, id) {
    const path = [];
    let graph = root;
    for (const part of String(id).split(/[/:]/)) {
        const node = graph?.getNodeById?.(part);
        if (!node) return [];
        path.push({graph, node});
        graph = node.subgraph;
    }
    return path;
}

function bounds(node) {
    return node.getBounding?.() ?? [node.pos[0], node.pos[1] - 26, node.size[0], node.size[1] + 26];
}

function graphClip(surface, rect) {
    const panel = surface.closest("#graph-canvas-container, .graph-canvas-panel")?.getBoundingClientRect() ?? rect;
    const tabs = document.querySelector(".workflow-tabs-container")?.getBoundingClientRect();
    const tabsBottom = tabs?.height && tabs.top < rect.bottom && tabs.right > rect.left && tabs.left < rect.right
        ? tabs.bottom : rect.top;
    const top = Math.max(0, panel.top - rect.top, tabsBottom - rect.top);
    const right = Math.max(0, rect.right - panel.right);
    const bottom = Math.max(0, rect.bottom - panel.bottom);
    const left = Math.max(0, panel.left - rect.left);
    return `inset(${top}px ${right}px ${bottom}px ${left}px)`;
}

export function showWatchSpotlight(canvas, changes, focus = true) {
    const surface = canvas?.canvas;
    const zoom = canvas?.ds;
    if (!surface || !zoom?.convertOffsetToCanvas || (focus && !canvas.centerOnNode)) return false;

    let graph = canvas.graph;
    let targets = changes.map(({path, severity}) => ({
        path: path.slice(path.findIndex(step => step.graph === graph)), severity,
    })).filter(target => target.path[0]?.graph === graph);
    if (!targets.length) return false;
    clearSpotlight?.();
    while (focus && canvas.openSubgraph && targets.every(({path}) => path.length > 1 && path[0].node === targets[0].path[0].node)) {
        const parent = targets[0].path[0].node;
        canvas.openSubgraph(parent.subgraph, parent);
        if (canvas.graph !== parent.subgraph) break;
        graph = canvas.graph;
        targets = targets.map(target => ({...target, path: target.path.slice(1)}));
    }
    const nodes = new Map();
    for (const {path, severity} of targets) {
        const {node} = path[0];
        if (nodes.get(node) !== "critical") nodes.set(node, severity);
    }
    if (focus) {
        const area = surface.getBoundingClientRect();
        const rectangles = [...nodes.keys()].map(bounds);
        const left = Math.min(...rectangles.map(rect => rect[0]));
        const top = Math.min(...rectangles.map(rect => rect[1]));
        const width = Math.max(...rectangles.map(rect => rect[0] + rect[2])) - left;
        const height = Math.max(...rectangles.map(rect => rect[1] + rect[3])) - top;
        zoom.scale = Math.max(zoom.min_scale ?? 0.1, Math.min(zoom.scale,
            area.width / (width + 100), area.height / (height + 100)));
        canvas.centerOnNode({pos: [left, top], size: [width, height]});
        canvas.setDirty?.(true, true);
    }

    const overlay = document.createElement("canvas");
    const context = overlay.getContext("2d");
    if (!context) return true;
    overlay.setAttribute("aria-hidden", "true");
    overlay.style.cssText = "position:fixed;pointer-events:none;z-index:80";
    document.body.append(overlay);
    let frame;
    const started = performance.now();
    let fadeEnd = started + 4000;
    let fadeDuration = 450;
    const opacityAt = now => Math.max(0, Math.min(1, (fadeEnd - now) / fadeDuration));
    function dismiss() {
        const now = performance.now();
        const opacity = opacityAt(now);
        fadeDuration = 180;
        fadeEnd = now + fadeDuration * opacity;
    }
    document.addEventListener("pointerdown", dismiss, {capture: true, once: true});
    const stop = clearSpotlight = () => {
        cancelAnimationFrame(frame);
        document.removeEventListener("pointerdown", dismiss, true);
        overlay.remove();
        clearSpotlight = undefined;
    };
    function draw(now) {
        if (now >= fadeEnd || canvas.graph !== graph || !surface.isConnected) {
            stop();
            return;
        }
        const rect = surface.getBoundingClientRect();
        Object.assign(overlay.style, {left: rect.left + "px", top: rect.top + "px",
            width: rect.width + "px", height: rect.height + "px",
            clipPath: graphClip(surface, rect), opacity: String(opacityAt(now))});
        if (overlay.width !== surface.width) overlay.width = surface.width;
        if (overlay.height !== surface.height) overlay.height = surface.height;
        const pixelRatio = canvas.dpr || 1;
        context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
        context.clearRect(0, 0, overlay.width / pixelRatio, overlay.height / pixelRatio);
        const visible = [...nodes].filter(([node]) => graph.getNodeById(node.id) === node).map(([node, severity]) => {
            const [x, y, w, h] = bounds(node);
            const [screenX, screenY] = zoom.convertOffsetToCanvas([x, y]);
            return {severity, box: [screenX - 4, screenY - 4, w * zoom.scale + 8, h * zoom.scale + 8]};
        });
        if (focus) {
            context.fillStyle = "rgba(0, 0, 0, 0.30)";
            context.fillRect(0, 0, overlay.width / pixelRatio, overlay.height / pixelRatio);
            context.globalCompositeOperation = "destination-out";
            context.fillStyle = "#000";
            for (const {box} of visible) context.fillRect(...box);
            context.globalCompositeOperation = "source-over";
        }
        context.lineWidth = 3;
        for (const {severity, box} of visible) {
            context.strokeStyle = watchColors[severity] ?? watchColors.warning;
            context.strokeRect(...box);
        }
        if (visible.length) frame = requestAnimationFrame(draw);
        else stop();
    }
    frame = requestAnimationFrame(draw);
    return true;
}
