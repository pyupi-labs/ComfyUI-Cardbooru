// Shared appearance, scoped to this package's DOM buttons.
export function styleButton(button, tile = false) {
    button.type = 'button';
    button.className = `${button.className || ''} cardbooru-button${tile ? ' cardbooru-tile' : ''}`.trim();
    button.style.cssText += ';box-sizing:border-box;appearance:none;background:var(--cardbooru-button-bg,var(--comfy-input-bg,#222));color:var(--input-text,#ddd);border:1px solid var(--cardbooru-button-border,var(--border-color,#666));border-radius:3px;font:inherit;cursor:pointer;';
    if (!tile) button.style.cssText += 'min-height:28px;padding:3px 10px;white-space:nowrap;';
    if (document.head && !document.getElementById('cardbooru-button-styles')) {
        const style = document.createElement('style');
        style.id = 'cardbooru-button-styles';
        style.textContent = `
            .cardbooru-button:hover:not(.cardbooru-tile):not(:disabled) { filter:brightness(1.2); }
            .cardbooru-button.cardbooru-tile:hover:not(:disabled),
            .cardbooru-button[aria-pressed="true"] {
                --cardbooru-button-bg:color-mix(in srgb,var(--comfy-input-bg,#222),var(--input-text,#ddd) 12%);
                --cardbooru-button-border:var(--input-text,#ddd);
            }
            .cardbooru-button:disabled { opacity:.4;cursor:default; }
            .cardbooru-button:focus-visible { outline:2px solid var(--input-text,#ddd);outline-offset:2px; }
        `;
        document.head.append(style);
    }
    return button;
}

export function bindHoldToDelete(remove, action) {
    const deleteHoldMs = 325;
    let deleteTimer = null, deleteProgress = null;
    function cancelDeleteHold() {
        if (deleteTimer !== null) clearTimeout(deleteTimer);
        deleteTimer = null;
        deleteProgress?.cancel();
        deleteProgress = null;
    }
    function startDeleteHold() {
        if (remove.disabled || deleteTimer !== null) return;
        const fill = {
            backgroundImage: "linear-gradient(#422b2d,#422b2d)",
            backgroundRepeat: "no-repeat",
            backgroundPosition: "left center",
            borderColor: "#956267",
        };
        deleteProgress = remove.animate?.([
            {...fill, backgroundSize: "0% 100%"},
            {...fill, backgroundSize: "100% 100%"},
        ], {duration: deleteHoldMs, easing: "linear", fill: "forwards"});
        deleteTimer = setTimeout(() => {
            cancelDeleteHold();
            action();
        }, deleteHoldMs);
    }
    remove.addEventListener("pointerdown", event => {
        if (event.button === 0 && event.isPrimary !== false) startDeleteHold();
    });
    remove.addEventListener("pointermove", event => {
        if (deleteTimer === null) return;
        const {left, top, right, bottom} = remove.getBoundingClientRect();
        if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) cancelDeleteHold();
    });
    for (const event of ["pointerup", "pointerleave", "pointercancel", "blur"]) {
        remove.addEventListener(event, cancelDeleteHold);
    }
    remove.addEventListener("keydown", event => {
        if (event.key === "Escape") cancelDeleteHold();
        if (event.key !== " " && event.key !== "Enter") return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) startDeleteHold();
    });
    remove.addEventListener("keyup", event => {
        if (event.key !== " " && event.key !== "Enter") return;
        event.preventDefault();
        event.stopPropagation();
        cancelDeleteHold();
    });
    return cancelDeleteHold;
}
