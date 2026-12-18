const watcher = "CardbooruEyeOfSauron";
const promptTools = new Set(["CardbooruPositive", "CardbooruPositiveNegative",
    "CardbooruPrompts", "CardbooruLoadImagePrompts"]);
const stringType = /^(?:primitive[ _-]?)?string(?:[ _-]?(?:literal|multiline|constant|primitive))?(?: *\([^)]*\))?$/i;
const imageInputType = /(?:^|,)\s*(?:IMAGE|MASK)\s*(?:,|$)/i;
const imageInputName = /^(?:images?|masks?)(?:_|$)/i;
const samplerSlots = new Map([["KSampler", "Widget 5"], ["KSamplerAdvanced", "Widget 6"]]);
const seedSlots = new Map([
    ["KSampler", {name: "seed", seed: "Widget 1", mode: "Widget 2"}],
    ["KSamplerAdvanced", {name: "noise_seed", seed: "Widget 2", mode: "Widget 3"}],
]);
const automaticSeedModes = new Set(["randomize", "increment", "decrement"]);

export function readLiveSampler(snapshot, findNode) {
    for (const item of snapshot.nodes) {
        const slot = samplerSlots.get(item.type);
        if (!slot) continue;
        const node = findNode(item.id);
        if (!node) continue;
        const seed = seedSlots.get(item.type);
        if (!node.inputs?.some(input => input.name === seed.name && input.link != null)) {
            const mode = node.widgets?.find(widget => widget.name === "control_after_generate")?.value;
            if (snapshot.format === "workflow") {
                const value = node.widgets?.find(widget => widget.name === seed.name)?.value;
                const entry = item.entries.find(([key]) => key === seed.name || key === seed.seed);
                if (entry && typeof value === "number") entry[1] = value;
            }
            if (mode === "fixed" || automaticSeedModes.has(mode)) {
                item.seedMode = mode;
                if (snapshot.format === "workflow") {
                    const entry = item.entries.find(([key]) => key === "control_after_generate" || key === seed.mode);
                    if (entry) entry[1] = mode;
                }
            }
        }
        if (snapshot.format !== "workflow" || node.inputs?.some(input => input.name === "sampler_name" && input.link != null)) continue;
        const value = node.widgets?.find(widget => widget.name === "sampler_name")?.value;
        if (typeof value !== "string") continue;
        const entry = item.entries.find(([key]) => key === "sampler_name" || key === slot);
        if (entry) entry[1] = value;
    }
}

export function normalizeWatchColor(value) {
    const hex = String(value ?? "").trim().toLowerCase();
    return /^#[\da-f]{3}$/.test(hex) ? "#" + [...hex.slice(1)].map(digit => digit.repeat(2)).join("") : hex;
}

function nodeGroups(groups, node) {
    const [x, y] = node.pos ?? [];
    const [width = 0, height = 0] = node.size ?? [];
    const centerX = x + width / 2;
    const centerY = y + height / 2;
    return (groups ?? []).filter(group => {
        const [left, top, w, h] = group.bounding ?? [];
        return centerX >= left && centerX <= left + w && centerY >= top && centerY <= top + h;
    }).map(group => ({title: group.title, color: normalizeWatchColor(group.color)}));
}

export function workflowSnapshot(data) {
    if (Array.isArray(data?.nodes)) {
        const definitions = new Map((data.definitions?.subgraphs ?? []).map(graph => [graph.id, graph]));
        const nodes = [];
        function visit(graph, path, ancestors, inheritedGroups = []) {
            for (const node of graph.nodes) {
                if (node.type === watcher) continue;
                const id = path + node.id;
                const widgets = node.widgets_values ?? [];
                const entries = Object.entries(widgets).map(([key, value]) => [
                    Array.isArray(widgets) ? `Widget ${Number(key) + 1}` : key, value,
                ]);
                const groups = [...inheritedGroups, ...nodeGroups(graph.groups, node)];
                nodes.push({id, type: node.type, title: node.title || node.type, entries,
                    imageInput: node.inputs?.some(input => imageInputType.test(input.type)) ?? false,
                    colors: [normalizeWatchColor(node.color), normalizeWatchColor(node.bgcolor)].filter(Boolean), groups});
                const definition = definitions.get(node.type);
                if (Array.isArray(definition?.nodes) && !ancestors.has(node.type)) {
                    visit(definition, id + "/", new Set([...ancestors, node.type]), groups);
                }
            }
        }
        visit(data, "", new Set());
        return {format: "workflow", hasPalette: true, nodes};
    }
    if (data && typeof data === "object" && !Array.isArray(data)) {
        const nodes = Object.entries(data);
        if (nodes.length && nodes.every(([, node]) => typeof node?.class_type === "string"
            && node.inputs && typeof node.inputs === "object" && !Array.isArray(node.inputs))) {
            return {
                format: "prompt",
                nodes: nodes.filter(([, node]) => node.class_type !== watcher).map(([id, node]) => ({
                    id, type: node.class_type, title: node._meta?.title || node.class_type,
                    entries: Object.entries(node.inputs),
                })),
            };
        }
    }
    throw new Error("Choose a ComfyUI workflow JSON or a PNG with workflow metadata.");
}

function sameValue(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) {
        return false;
    }
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length
        && keys.every(key => Object.hasOwn(b, key) && sameValue(a[key], b[key]));
}

export function workflowChanges(reference, current, settings = {}) {
    function matches(title, terms) {
        return terms?.some(term => (title ?? "").toLowerCase().includes(term.toLowerCase()));
    }
    function ignored(node) {
        if (!node) return false;
        return (settings.ignoreStrings !== false && stringType.test(node.type))
            || (settings.ignoreCardbooruPrompts !== false && promptTools.has(node.type))
            || (settings.ignoreImageInputs !== false && (node.imageInput
                || (reference.format === "prompt" && node.entries.some(([name, value]) =>
                    imageInputName.test(name) && Array.isArray(value)))))
            || matches(node.title, settings.nodeTitles)
            || (Array.isArray(node.colors) && !node.colors.length && settings.nodeColors?.includes("default"))
            || node.colors?.some(value => settings.nodeColors?.includes(value))
            || node.groups?.some(group => settings.groupColors?.includes(group.color || "default")
                || matches(group.title, settings.groupTitles));
    }
    const previousNodes = new Map(reference.nodes.map(node => [node.id, node]));
    const currentNodes = new Map(current.nodes.map(node => [node.id, node]));
    const changes = [];
    for (const old of reference.nodes) {
        const node = currentNodes.get(old.id);
        if (ignored(old) || ignored(node)) continue;
        const label = `${old.title} #${old.id}`;
        if (!node) {
            changes.push({label, severity: "critical", lines: ["Node removed"]});
            continue;
        }
        if (node.type !== old.type) {
            changes.push({label, nodeId: node.id, severity: "critical",
                lines: [`Node type: ${old.type} → ${node.type}`]});
            continue;
        }
        const before = new Map(old.entries);
        const after = new Map(node.entries);
        const seed = seedSlots.get(node.type);
        const seedMode = seed && (node.seedMode ?? after.get("control_after_generate") ?? after.get(seed.mode));
        const lines = [];
        for (const name of new Set([...before.keys(), ...after.keys()])) {
            // Values generated automatically are expected to vary; mode changes still matter.
            if (seed && automaticSeedModes.has(seedMode) && (name === seed.name || name === seed.seed)
                && typeof before.get(name) === "number" && typeof after.get(name) === "number") continue;
            if (before.has(name) === after.has(name) && sameValue(before.get(name), after.get(name))) continue;
            const from = before.has(name) ? JSON.stringify(before.get(name)) : "(missing)";
            const to = after.has(name) ? JSON.stringify(after.get(name)) : "(missing)";
            let label = name;
            if (samplerSlots.get(node.type) === name) label = "sampler_name";
            else if (seed?.seed === name) label = seed.name;
            else if (seed?.mode === name) label = "control_after_generate";
            lines.push(`${label}: ${from} → ${to}`);
        }
        if (lines.length) changes.push({label, nodeId: node.id, severity: "warning", lines});
    }
    for (const node of current.nodes) {
        if (!previousNodes.has(node.id) && !ignored(node)) {
            changes.push({label: `${node.title} #${node.id}`, nodeId: node.id, severity: "warning", lines: ["Node added"]});
        }
    }
    return changes;
}
