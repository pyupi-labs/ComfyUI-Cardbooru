import { app } from "../../scripts/app.js";

export const legacyNodeIds = Object.freeze({
    CardbooruConcatenate3: "CardbooruConcatenateX3",
    CardbooruConcatenate4: "CardbooruConcatenateX4",
    CardbooruConcatenateAnima: "CardbooruConcatenateClean",
    CardbooruConcatenateSpaces: "CardbooruConcatenateCleanAdvanced",
    CardbooruPrompts: "CardbooruPositiveNegative",
});

export function canonicalNodeId(name) {
    return Object.hasOwn(legacyNodeIds, name) ? legacyNodeIds[name] : name;
}

const textOutputNodes = new Set([
    "CardbooruConcatenateX3", "CardbooruConcatenateX4",
    "CardbooruConcatenateClean", "CardbooruConcatenateCleanAdvanced",
    "CardbooruConcatenateAnima3", "CardbooruConcatenateAnima3Advanced",
]);

function migrateTextOutput(node) {
    if (!textOutputNodes.has(canonicalNodeId(node.type))) return;
    const output = node.outputs?.[0];
    if (output?.type !== "STRING" || output.name !== "text") return;
    // Only the built-in name changes. Keep socket index, links, and custom labels.
    output.name = "STRING";
    if (output.localized_name === "text") output.localized_name = "STRING";
}

export function migrateNodeIds(graphData) {
    const visited = new WeakSet();
    const visit = value => {
        if (!value || typeof value !== "object" || visited.has(value)) return;
        visited.add(value);
        if (Array.isArray(value.nodes)) {
            for (const node of value.nodes) {
                if (!node || typeof node !== "object") continue;
                if (typeof node.type === "string") node.type = canonicalNodeId(node.type);
                migrateTextOutput(node);
                const searchName = node.properties?.["Node name for S&R"];
                if (typeof searchName === "string") node.properties["Node name for S&R"] = canonicalNodeId(searchName);
            }
        }
        visit(value.extra?.groupNodes);
        for (const [key, child] of Object.entries(value)) {
            // Prompts and user metadata may themselves contain node-like JSON.
            if (!["widgets_values", "properties", "extra", "_meta"].includes(key)) visit(child);
        }
    };
    visit(graphData);
}

const migrationNodes = new WeakSet();
app.registerExtension({
    name: "Cardbooru.NodeIds",
    beforeConfigureGraph(graphData) { migrateNodeIds(graphData); },
    loadedGraphNode(node) {
        migrateTextOutput(node);
        if (migrationNodes.has(node) || canonicalNodeId(node.type) === node.type) return;
        migrationNodes.add(node);
        const serialize = node.onSerialize;
        node.onSerialize = function (info) {
            const result = serialize?.apply(this, arguments);
            info.type = canonicalNodeId(info.type);
            const searchName = info.properties?.["Node name for S&R"];
            if (typeof searchName === "string") info.properties["Node name for S&R"] = canonicalNodeId(searchName);
            return result;
        };
    },
});
