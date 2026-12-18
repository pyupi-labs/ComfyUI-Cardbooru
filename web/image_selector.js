import { app } from "../../scripts/app.js";
import { bindNodeTitleHelp } from "./node_help.js";

const registeredSelectorTypes = new WeakSet();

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
        bindNodeTitleHelp(nodeType.prototype, {
            title: "Cardbooru · Image Selector",
            label: "Image Selector help",
            rows: [
                ["Example: ", "Generation → Hires Fix → Detailer", "#e6ca82"],
                ["save_all = false: ", "send only the last available stage.", "#e6ca82"],
                ["save_all = true: ", "send all available stages.", "#91d6a3"],
                ["Save with: ", "Save Image Extended (recommended) or your preferred save node.", "#8bc8ff"],
            ],
        });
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
