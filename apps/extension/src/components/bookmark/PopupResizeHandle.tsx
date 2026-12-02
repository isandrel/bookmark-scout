/**
 * The popup's bottom corner handle that resizes its window. Dragging updates the CSS variables
 * popup.html sizes itself with immediately, and the width and height settings are saved when the
 * drag or key press ends. The side panel fills its own pane, so it has no handle.
 */
import { type KeyboardEvent, type PointerEvent, useRef, useState } from 'react';

type Size = { width: number; height: number };

export function PopupResizeHandle() {
  const { value: width, setValue: setWidth } = useSetting('popupWidth');
  const { value: height, setValue: setHeight } = useSetting('popupHeight');
  const dragRef = useRef<{ x: number; y: number; size: Size } | null>(null);
  const [dragging, setDragging] = useState(false);

  const apply = (next: Size): Size => {
    const clamped = clampPopupSize(next.width, next.height);
    const root = document.documentElement.style;
    root.setProperty(POPUP_SIZE_CSS_VARS.width, `${clamped.width}px`);
    root.setProperty(POPUP_SIZE_CSS_VARS.height, `${clamped.height}px`);
    return clamped;
  };

  const save = (next: Size): void => {
    void setWidth(next.width);
    void setHeight(next.height);
  };

  const sizeAt = (clientX: number, clientY: number): Size => {
    const drag = dragRef.current;
    return drag
      ? {
          width: drag.size.width + clientX - drag.x,
          height: drag.size.height + clientY - drag.y,
        }
      : { width, height };
  };

  const endDrag = (event: PointerEvent<HTMLButtonElement>): void => {
    if (!dragRef.current) return;
    const next = apply(sizeAt(event.clientX, event.clientY));
    save(next);
    dragRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    const current = clampPopupSize(width, height);
    const widthStep = SETTING_NUMBER_BOUNDS.popupWidth.step;
    const heightStep = SETTING_NUMBER_BOUNDS.popupHeight.step;
    const next: Size | undefined = {
      ArrowLeft: { ...current, width: current.width - widthStep },
      ArrowRight: { ...current, width: current.width + widthStep },
      ArrowUp: { ...current, height: current.height - heightStep },
      ArrowDown: { ...current, height: current.height + heightStep },
      Home: {
        width: POPUP_SIZE_LIMITS.width.min,
        height: POPUP_SIZE_LIMITS.height.min,
      },
      End: {
        width: POPUP_SIZE_LIMITS.width.max,
        height: POPUP_SIZE_LIMITS.height.max,
      },
    }[event.key];
    if (!next) return;
    event.preventDefault();
    const clamped = apply(next);
    save(clamped);
  };

  if (!window.location.pathname.endsWith('/popup.html')) return null;

  return (
    <button
      type="button"
      aria-label={t('popup_resizeHandle')}
      title={t('popup_resizeHandle')}
      data-slot="popup-resize-handle"
      data-testid="popup-resize-handle"
      data-dragging={dragging || undefined}
      className={cn(
        'group absolute bottom-0 right-0 z-20 flex size-3 cursor-nwse-resize touch-none',
        'items-end justify-end bg-transparent p-0 outline-none',
      )}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        dragRef.current = {
          x: event.clientX,
          y: event.clientY,
          size: clampPopupSize(width, height),
        };
        setDragging(true);
      }}
      onPointerMove={(event) => {
        if (dragRef.current) apply(sizeAt(event.clientX, event.clientY));
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onKeyDown={handleKeyDown}
    >
      <span
        aria-hidden="true"
        className={cn(
          'mb-0.5 mr-0.5 size-1.5 border-b border-r border-line',
          'group-hover:border-ring group-focus-visible:border-ring group-data-dragging:border-ring',
        )}
      />
    </button>
  );
}
