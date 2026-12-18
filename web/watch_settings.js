import { styleButton } from "./button_style.js";
import { logColors } from "./dialog.js";
import { normalizeWatchColor } from "./workflow_reference.js";

// Fallback for frontend versions that do not expose their canvas color palette.
const fallbackWatchPalette = {
    red: {color: "#322", bgcolor: "#533", groupcolor: "#a88"},
    brown: {color: "#332922", bgcolor: "#593930", groupcolor: "#b06634"},
    green: {color: "#232", bgcolor: "#353", groupcolor: "#8a8"},
    blue: {color: "#223", bgcolor: "#335", groupcolor: "#88a"},
    pale_blue: {color: "#2a363b", bgcolor: "#3f5159", groupcolor: "#3f789e"},
    cyan: {color: "#233", bgcolor: "#355", groupcolor: "#8aa"},
    purple: {color: "#323", bgcolor: "#535", groupcolor: "#a1309b"},
    yellow: {color: "#432", bgcolor: "#653", groupcolor: "#b58b2a"},
    black: {color: "#222", bgcolor: "#000", groupcolor: "#444"},
};

function watchColorOptions(palette, isGroup, observed, selected) {
    // The native color picker uses the node background swatch for both nodes
    // and groups. Only the serialized colors used for matching differ.
    const options = [{name: "Default", sample: "#353535", values: ["default"]}];
    for (const [key, entry] of Object.entries(palette ?? fallbackWatchPalette)) {
        const sample = normalizeWatchColor(entry?.bgcolor ?? entry?.color ?? entry?.groupcolor);
        if (!sample || !CSS.supports("color", sample)) continue;
        const values = [...new Set((isGroup ? [entry.groupcolor] : [entry.bgcolor, entry.color])
            .map(normalizeWatchColor).filter(Boolean))];
        if (!values.length) continue;
        const name = key.replaceAll("_", " ").replace(/^./, letter => letter.toUpperCase());
        options.push({name, sample, values});
    }
    const known = new Set(options.flatMap(option => option.values));
    for (const value of new Set([...observed, ...selected].map(normalizeWatchColor))) {
        if (!value || known.has(value) || !CSS.supports("color", value)) continue;
        options.push({name: value, sample: value, values: [value]});
    }
    return options;
}

export function addWatchSettings(panel, settings, reference, current, save, palette) {
    const {dialog, content} = panel;
    const form = document.createElement("form");
    form.style.cssText = "display:grid;gap:12px";
    content.append(form);

    function field(text, input, stacked) {
        const label = document.createElement("label");
        label.style.cssText = stacked ? "display:grid;gap:4px" : "display:flex;gap:8px;align-items:center";
        label.append(...(stacked ? [text, input] : [input, text]));
        form.append(label);
        return input;
    }
    function checkbox(text, enabled) {
        const input = document.createElement("input");
        input.type = "checkbox";
        input.checked = enabled;
        return field(text, input, false);
    }
    function titles(text, values, example) {
        const input = document.createElement("textarea");
        input.placeholder = `Comma separated: ${example} A, ${example} B, ${example} C, etc`;
        input.value = (values ?? []).join(", ");
        input.rows = 1;
        input.wrap = "soft";
        input.style.cssText = "box-sizing:border-box;width:100%;min-width:0;min-height:34px;max-height:150px;padding:7px 9px;border:1px solid var(--border-color,#666);border-radius:4px;background:var(--comfy-input-bg,#222);color:inherit;font:inherit;line-height:1.35;white-space:pre-wrap;overflow-wrap:anywhere;overflow-y:auto;resize:none";
        field(text, input, true);
        function resize() {
            input.style.height = "auto";
            input.style.height = `${Math.min(150, Math.max(34, input.scrollHeight + 2))}px`;
        }
        input.addEventListener("input", resize);
        resize();
        return input;
    }
    function swatches(text, colors, selected = [], isGroup = false) {
        const group = document.createElement("fieldset");
        group.style.cssText = "min-width:0";
        const legend = document.createElement("legend");
        legend.textContent = text;
        group.append(legend);
        const values = new Set(selected.map(normalizeWatchColor));
        const options = watchColorOptions(palette, isGroup, colors, selected);
        const buttons = [];
        function updateSwatches() {
            for (const {button, option} of buttons) {
                button.setAttribute("aria-pressed", String(option.values.some(value => values.has(value))));
            }
        }
        for (const option of options) {
            const button = styleButton(document.createElement("button"), true);
            button.title = option.name;
            button.setAttribute("aria-label", `${text}: ${option.name}`);
            button.style.cssText += ";padding:5px;margin:3px";
            const sample = document.createElement("span");
            sample.style.cssText = "display:block;width:18px;height:18px;border-radius:50%;border:1px solid #aaa";
            sample.style.backgroundColor = option.sample;
            button.append(sample);
            button.onclick = () => {
                const active = option.values.some(value => values.has(value));
                for (const value of option.values) {
                    if (active) values.delete(value);
                    else values.add(value);
                }
                updateSwatches();
                updatePending();
            };
            buttons.push({button, option});
            group.append(button);
        }
        updateSwatches();
        form.append(group);
        return values;
    }

    const strings = checkbox("Skip string nodes", settings.ignoreStrings !== false);
    const prompts = checkbox("Skip Cardbooru prompt source nodes", settings.ignoreCardbooruPrompts !== false);
    const images = checkbox("Skip nodes with IMAGE or MASK inputs", settings.ignoreImageInputs !== false);
    const nodeTitles = titles("Skip node titles containing", settings.nodeTitles, "Node");
    const groupTitles = titles("Skip group titles containing", settings.groupTitles, "Group");
    const nodes = [...(reference?.nodes ?? []), ...current.nodes];
    const nodeColors = swatches("Skip node colors", nodes.flatMap(node => node.colors ?? []), settings.nodeColors);
    const groupColors = swatches("Skip group colors", nodes.flatMap(node => (node.groups ?? []).map(group => group.color)),
        settings.groupColors, true);
    if (reference && !reference.hasPalette) {
        const note = document.createElement("small");
        note.textContent = reference.format === "prompt"
            ? "API references have no colors or groups. These filters use matching nodes on the canvas."
            : "Re-import the reference to include its original colors and groups.";
        form.append(note);
    }
    const apply = styleButton(document.createElement("button"));
    apply.type = "submit";
    apply.textContent = "Apply";
    form.append(apply);
    function readSettings() {
        const terms = input => input.value.split(/[,\n]/).map(term => term.trim()).filter(Boolean);
        return {
            ignoreStrings: strings.checked, ignoreCardbooruPrompts: prompts.checked,
            ignoreImageInputs: images.checked,
            nodeTitles: terms(nodeTitles), groupTitles: terms(groupTitles),
            nodeColors: [...nodeColors].sort(), groupColors: [...groupColors].sort(),
        };
    }
    const initial = JSON.stringify(readSettings());
    function updatePending() {
        panel.hasPendingChanges = JSON.stringify(readSettings()) !== initial;
        const [background, border] = panel.hasPendingChanges ? logColors.success : ["", ""];
        apply.style.backgroundColor = background;
        apply.style.borderColor = border;
    }
    form.addEventListener("input", updatePending);
    form.addEventListener("change", updatePending);
    form.addEventListener("submit", event => {
        event.preventDefault();
        save(readSettings());
        panel.hasPendingChanges = false;
        dialog.close();
    });
}
