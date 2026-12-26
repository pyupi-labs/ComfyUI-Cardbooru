import { app } from "../../scripts/app.js";
import { bindNodeTitleHelp } from "./node_help.js";

const registered = new WeakSet();
const modes = ["Performance", "Balanced", "Quality"];
const names = ["width", "height", "upscale_by", "min_tile_size", "max_tile_size",
    "divisible_by", "square_tiles", "optimization", "tile_padding"];
const roundUp = (value, quantum = 8) => Math.ceil(value / quantum) * quantum;
const gcd = (a, b) => b ? gcd(b, a % b) : a;
const less = (a, b) => {
    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return a[i] < b[i];
    }
    return false;
};

// Local preview mirrors tile_calculator.py. Known image metadata can supply
// dimensions before execution; other linked values require the server result.
export function previewTiles(width, height, scale, min, max, divisor, square, mode, padding = 32) {
    if (![width, height, min, max, divisor, padding].every(Number.isInteger) ||
        !(width >= 1 && width <= 16384 && height >= 1 && height <= 16384 &&
          scale >= .05 && scale <= 4)) throw new Error("Invalid source size or upscale factor.");
    if (!(min >= 64 && min <= max && max <= 8192 && divisor >= 1 && divisor <= 8192 &&
          padding >= 0 && padding <= 8192)) throw new Error("Invalid tile limits, divisor or padding.");
    if (!modes.includes(mode)) throw new Error("Unknown optimization mode.");
    const quantum = 8 * divisor / gcd(8, divisor);
    const first = roundUp(min, quantum), last = Math.floor(max / quantum) * quantum;
    if (first > last) throw new Error("No aligned tile size fits the limits.");
    const W = roundUp(width * scale), H = roundUp(height * scale), area = W * H;
    const axis = target => {
        const list = [];
        for (let size = first; size <= Math.min(last, Math.max(first, roundUp(target, quantum))); size += quantum) {
            list.push([size, Math.ceil(target / size), (target - 1) % size + 1, roundUp(size + padding)]);
        }
        return list;
    };
    let best, result;
    function evaluate([tw, cols, ew, pw], [th, rows, eh, ph]) {
        const count = cols * rows, peak = pw * ph, work = count * peak;
        let score;
        if (mode === "Performance") score = [count, work, peak];
        else if (mode === "Quality") {
            const useful = Math.min(tw, W) * Math.min(th, H);
            const penalty = Math.max(0, count * tw * th / area - 1.15) +
                Math.max(0, .5 - ew * eh / useful);
            score = [count, Math.round(penalty * 1e9) / 1e9, -useful, work, peak];
        }
        else {
            let band = Math.max(0, peak - 1600000) / 1600000;
            if (area >= 1000000) band += .15 * Math.max(0, 1000000 - peak) / 1000000;
            const cost = work / area + .12 * count + .55 * peak / 1600000 + band;
            score = [Math.round(cost * 1e9) / 1e9, count, work, peak];
        }
        score.push(Math.abs(tw * H - th * W), tw, th);
        if (!best || less(score, best)) {
            best = score;
            result = {source: [width, height], target: [W, H], tile: [tw, th],
                grid: [cols, rows], padded: [pw, ph], tile_count: count};
        }
    }
    if (square) {
        for (const [size, , , padded] of axis(Math.max(W, H))) {
            evaluate([size, Math.ceil(W / size), (W - 1) % size + 1, padded],
                [size, Math.ceil(H / size), (H - 1) % size + 1, padded]);
        }
    } else {
        const ys = axis(H);
        for (const x of axis(W)) for (const y of ys) evaluate(x, y);
    }
    return result;
}

// Pre-release workflows used [tile_width, tile_height, upscale_by] outputs
// and [width, height, upscale_by] positional widgets. Migrate by slot names
// before LiteGraph restores links and widget values; named values need no change.
export function migrateTileCalculatorLayout(workflow) {
    const visited = new WeakSet();
    function visit(graph) {
        if (!graph || typeof graph !== "object" || visited.has(graph)) return;
        visited.add(graph);
        if (Array.isArray(graph.nodes)) {
            const migrated = new Set();
            for (const node of graph.nodes) {
                if (node?.type !== "CardbooruTileCalculator" ||
                    node.outputs?.map(slot => slot.name).join(",") !== "tile_width,tile_height,upscale_by") continue;
                const [width, height, scale] = node.outputs;
                node.outputs = [scale, width, height];
                node.outputs.forEach((slot, index) => {
                    if (Object.hasOwn(slot, "slot_index")) slot.slot_index = index;
                });
                if (Array.isArray(node.widgets_values) && node.widgets_values.length >= 3) {
                    const values = node.widgets_values;
                    values.splice(0, 3, values[2], values[0], values[1]);
                }
                migrated.add(String(node.id));
            }
            for (const link of Object.values(graph.links ?? {})) {
                if (Array.isArray(link)) {
                    if (migrated.has(String(link[1])) && [0, 1, 2].includes(link[2])) link[2] = (link[2] + 1) % 3;
                } else if (link && migrated.has(String(link.origin_id)) && [0, 1, 2].includes(link.origin_slot)) {
                    link.origin_slot = (link.origin_slot + 1) % 3;
                }
            }
        }
        visit(graph.extra?.groupNodes);
        for (const [key, value] of Object.entries(graph)) {
            if (!["widgets_values", "widgets_values_named", "properties", "extra", "_meta"].includes(key)) visit(value);
        }
    }
    visit(workflow);
}

app.registerExtension({
    name: "Cardbooru.TileCalculator",
    beforeConfigureGraph(graphData) { migrateTileCalculatorLayout(graphData); },
    beforeRegisterNodeDef(nodeType, nodeData) {
        if (nodeData.name !== "CardbooruTileCalculator" || registered.has(nodeType)) return;
        registered.add(nodeType);
        bindNodeTitleHelp(nodeType.prototype, {
            title: "Cardbooru · Tile Calculator",
            label: "Tile Calculator help",
            height: 280,
            rows: [
                ["Connections: ", "Use IMAGE or manual width/height (including linked Image Size). A direct Load Image + Prompts connection previews its selected image without running. Connect all three outputs to Ultimate SD Upscale. Match tile_padding separately.", "#8bc8ff"],
                ["Performance: ", "Fewest redraw tiles, then lowest estimated sampled area."],
                ["Balanced: ", "Balances redraw count, processed area and padded tile size; softly favors an Anima-inspired 1–1.6 MP sampling area.", "#91d6a3"],
                ["Quality: ", "Fewer splits and larger useful tiles, tolerating modest extra coverage while penalizing thin edges. Not guaranteed better quality."],
                ["Estimate: ", "FLS + LLLite rounds target and padded sampling sizes up to multiples of 8. Padding does not change the redraw grid. Seam fix passes are excluded.", "#e6ca82"],
                ["VRAM: ", "Padded size assumes force_uniform_tiles. The diffusion model, batch, VAE and guidance also affect memory; the node does not measure VRAM."],
            ],
        });
        const created = nodeType.prototype.onNodeCreated;
        nodeType.prototype.onNodeCreated = function () {
            const response = created?.apply(this, arguments);
            const node = this;
            const panel = document.createElement("div");
            // The translucent dark surface inherits the node's background tone.
            // Reserve enough layout space for the content and its internal padding.
            panel.style.cssText = "box-sizing:border-box;width:100%;height:100%;padding:8px 10px;display:flex;flex-direction:column;justify-content:center;gap:3px;background:rgba(0,0,0,.58);border-radius:7px;color:#fff;font:12px/1.4 Inter,Arial,sans-serif;text-align:center";
            const summary = node.addDOMWidget("cardbooru_tile_summary", "cardbooru", panel, {serialize: false, margin: 6});
            const summaryHeight = 104;
            summary.computeSize = width => [width, summaryHeight];
            summary.computeLayoutSize = () => ({minWidth: 0, minHeight: summaryHeight, maxHeight: summaryHeight});
            let subscribedLoader = null, unsubscribe = null, disposed = false;
            const imageInput = () => (node.inputs ?? []).find(input => input.name === "image" && input.link != null);
            function imageLoader(input) {
                if (!input || !node.graph) return null;
                const graph = node.graph;
                const link = graph.getLink?.(input.link) ?? graph.links?.get?.(input.link) ?? graph.links?.[input.link];
                if (!link || link.origin_slot !== 0) return null;
                const source = graph.getNodeById?.(link.origin_id);
                if (source?.cardbooruSubscribeImageSize && (source.mode == null || source.mode === 0)) return source;
                return null;
            }
            function subscribe(loader) {
                if (loader === subscribedLoader) return;
                unsubscribe?.();
                subscribedLoader = loader;
                unsubscribe = loader?.cardbooruSubscribeImageSize(refresh) ?? null;
            }
            const format = v => v.join(" × ");
            function element(text, style) {
                const el = document.createElement("div");
                el.textContent = text;
                el.style.cssText = style;
                return el;
            }
            const render = (data, status) => {
                panel.title = status;
                const hero = element(format(data.tile),
                    "font:bold 20px/1.2 Inter,Arial,sans-serif;letter-spacing:.2px;color:#fff");
                const megapixels = (data.tile[0] * data.tile[1] / 1e6).toFixed(2);
                const area = element(megapixels + " MP",
                    "font-size:12px;color:rgba(255,255,255,.67)");
                const grid = element(format(data.grid) + " (" + data.tile_count + " tiles)",
                    "padding-top:5px;border-top:1px solid rgba(255,255,255,.12);font-size:12px;color:rgba(255,255,255,.67)");
                panel.replaceChildren(hero, area, grid);
                node.setDirtyCanvas?.(true, true);
            };
            function showMessage(message) {
                panel.title = message;
                panel.replaceChildren(element(message, "color:rgba(255,255,255,.62);font-size:13px;white-space:pre-line"));
                node.setDirtyCanvas?.(true, true);
            }
            let syncingDimensions = false;
            function syncSourceDimensions(size) {
                if (!Array.isArray(size) || size.length !== 2 ||
                    !size.every(value => Number.isInteger(value) && value > 0 && value <= 16384)) return;
                syncingDimensions = true;
                try {
                    for (const [index, name] of ["width", "height"].entries()) {
                        // Explicitly connected INT inputs are still owned by their source.
                        if ((node.inputs ?? []).some(input => input.name === name && input.link != null)) continue;
                        const widget = node.widgets.find(widget => widget.name === name);
                        if (widget && widget.value !== size[index]) widget.value = size[index];
                    }
                } finally {
                    syncingDimensions = false;
                }
            }
            function refresh() {
                if (disposed || syncingDimensions) return;
                const input = imageInput();
                const loader = imageLoader(input);
                subscribe(loader);
                // IMAGE takes precedence over width and height, even when both
                // manual dimension widgets have been converted to linked inputs.
                const unknown = (node.inputs ?? []).some(item => item.link != null &&
                    item !== input && !(input && ["width", "height"].includes(item.name)));
                const size = loader?.cardbooruGetImageSize?.();
                if (size) syncSourceDimensions(size);
                if (unknown || (input && !size)) {
                    showMessage(loader && !unknown
                        ? "Waiting for image dimensions…"
                        : "Run workflow to calculate\nusing connected inputs.");
                } else {
                    try {
                        const values = names.map(name => node.widgets.find(w => w.name === name)?.value);
                        if (size) [values[0], values[1]] = size;
                        if (!size && (!values[0] || !values[1])) {
                            showMessage("Connect an image");
                        } else {
                            render(previewTiles(...values), size ? "Live image estimate" : "Manual estimate");
                        }
                    } catch (error) {
                        showMessage(error.message);
                    }
                }
                node.setDirtyCanvas?.(true, true);
            }
            for (const name of names) {
                const widget = node.widgets.find(w => w.name === name);
                if (!widget) continue;
                const callback = widget.callback;
                widget.callback = function () {
                    const result = callback?.apply(this, arguments);
                    refresh();
                    return result;
                };
            }
            // Use the native layout minimum rather than retaining the prototype's
            // tall saved geometry. Respect custom widths on subsequent reloads.
            const compactWidth = 300;
            const layoutKey = "cardbooruTileCompactLayout";
            function fitSize(preferCompactWidth = false) {
                if (disposed || !node.size) return;
                const minimum = node.computeSize?.();
                if (!minimum) return;
                const width = Math.max(minimum[0], preferCompactWidth ? compactWidth : node.size[0]);
                node.setSize?.([width, minimum[1]]);
                node.properties ||= {};
                node.properties[layoutKey] = true;
                node.setDirtyCanvas?.(true, true);
            }
            for (const hook of ["onConfigure", "onConnectionsChange", "onAdded"]) {
                const original = node[hook];
                node[hook] = function () {
                    const result = original?.apply(this, arguments);
                    if (hook !== "onConnectionsChange" || arguments[0] === 1) {
                        const oldDefaultWidth = hook === "onConfigure" &&
                            !arguments[0]?.properties?.[layoutKey] && Math.abs(node.size[0] - 340) < 1;
                        fitSize(oldDefaultWidth);
                        refresh();
                        // Saved graphs may connect nodes only after configuring them.
                        // Refit after their inputs and widget visibility are restored.
                        queueMicrotask(() => { fitSize(); refresh(); });
                    }
                    return result;
                };
            }
            const executed = node.onExecuted;
            node.onExecuted = function (message) {
                const result = executed?.apply(this, arguments);
                const data = message?.tile_calculation?.[0];
                const manual = ["width", "height"].every(name => node.widgets.find(w => w.name === name)?.value > 0 ||
                    (node.inputs ?? []).some(input => input.name === name && input.link != null));
                if (data && (imageInput() || manual)) {
                    if (imageInput()) {
                        // Do not overwrite a newer selected image's dimensions with
                        // the result of an earlier execution.
                        const liveSize = imageLoader(imageInput())?.cardbooruGetImageSize?.();
                        syncSourceDimensions(liveSize ?? data.source);
                    }
                    render(data, "Last execution");
                }
                return result;
            };
            const removed = node.onRemoved;
            node.onRemoved = function () {
                disposed = true;
                unsubscribe?.();
                subscribedLoader = null;
                return removed?.apply(this, arguments);
            };
            fitSize(true);
            refresh();
            return response;
        };
    },
});
