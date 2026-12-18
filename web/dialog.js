export function showCenteredDialog(dialog) {
    // Host CSS resets can remove the browser's default dialog auto margins.
    // Set viewport positioning explicitly for every Cardbooru modal.
    Object.assign(dialog.style, {
        position: "fixed",
        inset: "0",
        margin: "auto",
        transform: "none",
        boxSizing: "border-box",
        maxWidth: "calc(100vw - 32px)",
        maxHeight: dialog.style.maxHeight || "calc(100vh - 32px)",
        overflow: "auto",
    });
    dialog.showModal();
}

export function forwardWidgetWheel(element, app) {
    element.addEventListener("wheel", (event) => {
        const canvas = app.canvas;
        if (event.defaultPrevented || !canvas?.processMouseWheel) return;
        event.stopPropagation();
        canvas.processMouseWheel(event);
    }, {passive: false});
}

export function closeOnBackdropClick(dialog, canClose = () => true) {
    function isBackdrop(event) {
        if (event.target !== dialog) return false;
        const {left, right, top, bottom} = dialog.getBoundingClientRect();
        return event.clientX < left || event.clientX >= right ||
            event.clientY < top || event.clientY >= bottom;
    }

    let startedOnBackdrop = false;
    dialog.addEventListener("pointerdown", (event) => {
        startedOnBackdrop = isBackdrop(event);
    });
    dialog.addEventListener("click", (event) => {
        if (startedOnBackdrop && isBackdrop(event) && canClose()) dialog.close();
        startedOnBackdrop = false;
    });
}

export const logColors = {
    success: ["#263a30", "#4e775f"],
    warning: ["#413722", "#8a7544"],
    error: ["#422b2d", "#956267"],
};

export function bindStatusLog(button, title, styleButton, beforeOpen) {
    let dialog, content;
    const log = {
        state: "idle",
        message: "",
        set(state, message, label) {
            log.state = state;
            log.message = message;
            const [background, border] = logColors[state] ?? ["", ""];
            button.style.backgroundColor = background;
            button.style.borderColor = border;
            button.title = `Log · ${label}`;
            button.setAttribute("aria-label", button.title);
            if (content) content.textContent = message;
        },
        close() { dialog?.close(); },
    };
    button.setAttribute("aria-haspopup", "dialog");
    button.onclick = () => {
        if (dialog) return;
        beforeOpen?.();
        const panel = dialog = document.createElement("dialog");
        panel.setAttribute("aria-label", title);
        panel.style.cssText = "width:580px;background:#202020;color:#eee;border:1px solid #666;border-radius:3px;padding:18px";
        closeOnBackdropClick(panel);
        const close = styleButton(document.createElement("button"));
        close.textContent = "Close";
        close.onclick = log.close;
        content = document.createElement("div");
        content.textContent = log.message;
        content.setAttribute("role", "status");
        content.style.cssText = "margin-top:12px;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text";
        panel.append(close, content);
        panel.onclose = () => {
            panel.remove();
            dialog = content = null;
        };
        document.body.append(panel);
        showCenteredDialog(panel);
        close.focus?.();
    };
    return log;
}
