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

export function closeOnBackdropClick(dialog) {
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
        if (startedOnBackdrop && isBackdrop(event)) dialog.close();
        startedOnBackdrop = false;
    });
}
