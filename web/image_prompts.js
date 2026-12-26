import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { bindHoldToDelete, styleButton } from "./button_style.js";
import { bindStatusLog, forwardWidgetWheel } from "./dialog.js";

const registeredImagePromptTypes = new WeakSet();

app.registerExtension({
    name: "cardbooru.imagePrompts",
    async beforeRegisterNodeDef(nodeType, nodeData) {
        if (nodeData.name !== "CardbooruLoadImagePrompts") return;
        if (registeredImagePromptTypes.has(nodeType)) return;
        registeredImagePromptTypes.add(nodeType);
        const created = nodeType.prototype.onNodeCreated;
        nodeType.prototype.onNodeCreated = function () {
            const result = created?.apply(this, arguments);
            const node = this;
            node.properties ||= {};
            const widget = name => node.widgets.find(w => w.name === name);
            const upload = widget("upload");
            const buttonHeight = 28;
            if (upload?.type === "button") {
                upload.label = "Choose file to upload";
                upload.computeSize = width => [width, buttonHeight];
                // The native canvas button draws using its own height getter.
                Object.defineProperty(upload, "height", {configurable: true, get: () => buttonHeight});
                const drawUpload = upload.drawWidget;
                if (typeof drawUpload === "function") {
                    upload.drawWidget = function (ctx, ...args) {
                        if (node.mouseOver?.overWidget !== this || this.computedDisabled) {
                            return drawUpload.call(this, ctx, ...args);
                        }
                        ctx.save();
                        try {
                            ctx.filter = "brightness(1.2)";
                            return drawUpload.call(this, ctx, ...args);
                        } finally {
                            ctx.restore();
                        }
                    };
                }
            }
            const editors = ["positive", "negative"].map(key => ({key,
                editVersion: 0,
                prompt: widget(`${key}_prompt`), edited: widget(`use_edited_${key}`)}));
            let revision = 0, disposed = false;
            let imageReloadQueued = false;
            let imageSize = null, sizedImage = null;
            const sizeListeners = new Set();
            node.cardbooruGetImageSize = () => sizedImage === widget("image").value ? imageSize : null;
            node.cardbooruSubscribeImageSize = listener => {
                sizeListeners.add(listener);
                return () => sizeListeners.delete(listener);
            };
            function publishImageSize(image, size) {
                sizedImage = image;
                imageSize = Array.isArray(size) && size.length === 2 &&
                    size.every(value => Number.isInteger(value) && value > 0) ? [...size] : null;
                for (const listener of sizeListeners) listener();
            }
            const box = document.createElement("div");
            forwardWidgetWheel(box, app);
            const margin = 2;
            const horizontalPadding = (upload?.constructor.margin ?? 15) - margin;
            box.style.cssText = `padding:0 ${horizontalPadding}px;box-sizing:border-box;height:100%;color:var(--input-text,#eee)`;
            const refresh = document.createElement("button");
            refresh.textContent = "Refresh";
            refresh.title = "Reread metadata and replace local prompt edits";
            const controls = document.createElement("div");
            controls.style.cssText = `display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px 8px;width:100%;font:${node.innerFontStyle || "12px Inter, sans-serif"}`;
            const previewButton = document.createElement("button");
            previewButton.textContent = "Preview";
            previewButton.title = "Show final prompts from the last execution";
            previewButton.onclick = () => node.cardbooruOpenPromptPreview?.();
            const clearButton = document.createElement("button");
            clearButton.textContent = "Delete";
            clearButton.title = "Hold to clear the selected image and prompts";
            clearButton.setAttribute("aria-label", "Hold Delete to clear the selected image and prompts");
            const cancelDeleteHold = bindHoldToDelete(clearButton, () => {
                widget("image").value = "";
                load();
            });
            const logButton = document.createElement("button");
            logButton.textContent = "Log";
            const log = bindStatusLog(logButton, "Cardbooru Image Prompt Log", styleButton);
            function showReadResult(source, warnings = []) {
                log.set(warnings.length ? "warning" : "success", [source, ...warnings].filter(Boolean).join("\n"),
                    warnings.length ? "Prompt metadata warning" : "Prompts ready");
            }
            for (const button of [refresh, previewButton, clearButton, logButton]) {
                styleButton(button);
                button.style.cssText += `;min-width:0;height:${buttonHeight}px;padding:0`;
            }
            logButton.style.gridColumn = "2";
            controls.append(refresh, previewButton, clearButton, logButton);
            // ComfyUI supplies the native image preview.
            box.append(controls);
            const dom = node.addDOMWidget("image_prompt_status", "cardbooru", box, {serialize: false, margin});
            dom.computeSize = width => [width, buttonHeight * 2 + 6 + margin * 2];
            const defaultNodeHeight = 760;
            for (const editor of editors) {
                // Preserve serialized widget positions and API inputs for older workflows.
                editor.edited.hidden = true;
                const textarea = editor.prompt.element ?? editor.prompt.inputEl;
                if (textarea?.style) {
                    textarea.style.lineHeight = "1.2";
                    textarea.style.overflowY = "auto";
                }
                // Ten lines at ComfyUI's default 10 px font, plus textarea and widget padding.
                const promptHeight = 10 * 12 + 4 + 2 * (editor.prompt.margin ?? 0);
                editor.prompt.computeLayoutSize = () => {
                    const extraHeight = Math.max(0, node.size[1] - defaultNodeHeight);
                    return {minWidth: 0, minHeight: promptHeight, maxHeight: promptHeight + Math.floor(extraHeight / 6)};
                };
                node.widgets.splice(node.widgets.indexOf(editor.prompt), 1);
                node.widgets.push(editor.prompt);
            }
            node.size = [460, defaultNodeHeight];
            function setText(editor, text) {
                editor.updating = true;
                try {
                    editor.prompt.value = text;
                    if (editor.prompt.inputEl) editor.prompt.inputEl.value = text;
                } finally {
                    editor.updating = false;
                }
            }
            function apply(data, reset = false, versions = null) {
                for (const editor of editors) {
                    if (versions && versions[editor.key] !== editor.editVersion) continue;
                    if (reset || !editor.edited.value) {
                        editor.edited.value = false;
                        delete node.properties.cardbooruManualPrompts?.[editor.key];
                        setText(editor, data[editor.key] ?? "");
                    }
                }
                showReadResult(data.source, data.warnings);
                node.graph?.setDirtyCanvas(true, true);
            }
            async function load(reset = false) {
                cancelDeleteHold();
                const ticket = ++revision;
                const image = widget("image").value;
                clearButton.disabled = !image;
                if (reset || sizedImage !== image || !image) publishImageSize(image, null);
                if (!image) {
                    delete node.properties.cardbooruLoadedImage;
                    delete node.properties.cardbooruManualPrompts;
                    node.imgs = null;
                    node.imageIndex = null;
                    for (const editor of editors) {
                        editor.edited.value = false;
                        setText(editor, "");
                    }
                    node.cardbooruClearPromptPreview?.();
                    log.set("error", "Select or upload an image.", "No image selected");
                    node.graph?.setDirtyCanvas(true, true);
                    return;
                }
                const changed = node.properties.cardbooruLoadedImage !== image;
                if (changed) {
                    delete node.properties.cardbooruManualPrompts;
                    for (const editor of editors) {editor.edited.value = false; setText(editor, "");}
                    node.properties.cardbooruLoadedImage = image;
                }
                const versions = Object.fromEntries(editors.map(e => [e.key, e.editVersion]));
                log.set("loading", "Reading prompt metadata…", "Loading");
                const query = new URLSearchParams({image,
                    sampler_id: widget("sampler_id").value || "",
                    ...Object.fromEntries(["replace_underscores", "preserve_score_tags", "clean_commas"].map(name => [name, String(widget(name).value)]))});
                try {
                    const response = await api.fetchApi(`/cardbooru/image-prompts?${query}`, {cache: "no-store"});
                    const data = await response.json();
                    if (disposed || ticket !== revision || image !== widget("image").value) return;
                    if (!response.ok) throw new Error(data.error || `Error ${response.status}`);
                    apply(data, reset, versions);
                    publishImageSize(image, data.image_size);
                } catch (error) {
                    if (!disposed && ticket === revision) log.set("error", error.message, "Prompt metadata error");
                }
            }
            refresh.onclick = () => load(true);
            function imageSelected() {
                if (imageReloadQueued) return;
                imageReloadQueued = true;
                publishImageSize(widget("image").value, null);
                queueMicrotask(() => {
                    imageReloadQueued = false;
                    if (!disposed) load(true);
                });
            }
            const imageWidget = widget("image");
            const imageCallback = imageWidget.callback;
            imageWidget.callback = function () {
                imageCallback?.apply(this, arguments);
                imageSelected();
            };
            // The native uploader reports completion here even if it replaces the combo callback.
            const widgetChanged = node.onWidgetChanged;
            node.onWidgetChanged = function (name) {
                widgetChanged?.apply(this, arguments);
                if (name === "image") imageSelected();
            };
            for (const name of ["sampler_id", "replace_underscores", "preserve_score_tags", "clean_commas"]) {
                const input = widget(name), callback = input.callback;
                input.callback = function () {callback?.apply(this, arguments); load();};
            }
            for (const editor of editors) {
                const callback = editor.prompt.callback;
                editor.prompt.callback = function () {
                    callback?.apply(this, arguments);
                    if (editor.updating) return;
                    editor.edited.value = true;
                    (node.properties.cardbooruManualPrompts ??= {})[editor.key] = true;
                    editor.editVersion++;
                    node.graph?.setDirtyCanvas(true, true);
                };
            }
            const executed = node.onExecuted;
            node.onExecuted = function (message) {
                executed?.apply(this, arguments);
                // Editors are inputs, not execution snapshots. Preview owns output text.
                const status = message?.status?.[0];
                if (message?.image?.[0] === widget("image").value && typeof status === "string" && status) {
                    const [source, ...warnings] = status.trimEnd().split("\n");
                    showReadResult(source, warnings.filter(Boolean));
                }
            };
            const configured = node.onConfigure;
            node.onConfigure = function () {
                configured?.apply(this, arguments);
                for (const editor of editors) {
                    editor.edited.hidden = true;
                    // Older workflows can have an enabled override with an uninitialized editor.
                    if (!editor.prompt.value && !node.properties.cardbooruManualPrompts?.[editor.key]) {
                        editor.edited.value = false;
                    }
                }
                load();
            };
            const removed = node.onRemoved;
            node.onRemoved = function () {
                disposed = true;
                revision++;
                publishImageSize(null, null);
                sizeListeners.clear();
                cancelDeleteHold();
                log.close();
                removed?.apply(this, arguments);
            };
            load();
            return result;
        };
    },
});
