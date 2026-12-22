import {
  ALL_INTERACTIVE_SELECTORS,
  CONTROL_ELEMENTS,
} from '../shared/constants';
import { getSecureRandomString } from '../shared/crypto';
import {
  getUnshadowedMethod,
  safeAddClass,
  safeApply,
  safeClosest,
  safeContains,
  safeElementsFromPoint,
  safeGetParentElement,
  safeGetShadowRoot,
  safeGetStyle,
  safeGetTagName,
  safeGetTextContent,
  safeHasAttributes,
  safeMatches,
  safeQuerySelectorAll,
  safeRemoveClass,
} from '../shared/dom';
import {
  DEFAULT_SETTINGS,
  type Settings,
  validateSettings,
} from '../shared/settings';

export {
  getUnshadowedMethod,
  safeApply,
  safeClosest,
  safeMatches,
} from '../shared/dom';

const NativeEvent = typeof Event !== 'undefined' ? Event : null;
const objectToString = Object.prototype.toString;

export function isEventInstance(obj: unknown): obj is Event {
  if (!obj || typeof obj !== 'object') return false;
  if (NativeEvent && obj instanceof NativeEvent) return true;
  try {
    return (
      safeApply(objectToString, obj, []) === '[object Event]' ||
      ('type' in obj && 'target' in obj && 'preventDefault' in obj)
    );
  } catch {
    return false;
  }
}

const FAST_INTERACTIVE_TAGS = new Set([
  'INPUT',
  'TEXTAREA',
  'SELECT',
  'BUTTON',
  'CANVAS',
  'YTD-APP',
]);

// Performance optimization: Fast-path interactive element check during event composed path traversals.
// Bypasses expensive safeMatches CSS selector evaluation when an element has no attributes,
// avoiding selector matching on attribute-less DOM nodes while guaranteeing exact selector accuracy.
export function isInteractiveElement(item: Element): boolean {
  try {
    const tag = safeGetTagName(item);
    if (FAST_INTERACTIVE_TAGS.has(tag)) {
      return true;
    }
    if (!safeHasAttributes(item)) {
      return false;
    }
    return safeMatches(item, ALL_INTERACTIVE_SELECTORS);
  } catch {
    return safeMatches(item, ALL_INTERACTIVE_SELECTORS);
  }
}

function isElementNode(item: unknown): item is Element {
  return Boolean(
    item &&
      typeof item === 'object' &&
      'nodeType' in item &&
      (item as Node).nodeType === 1,
  );
}

// Performance optimization: Avoid redundant CSS selector matching on target element.
// isInteractiveElement(curr) already evaluates whether curr matches ALL_INTERACTIVE_SELECTORS.
// Calling safeClosest on curr.parentElement avoids re-evaluating the multi-selector CSS rule
// against curr when isInteractiveElement returns false.
// Performance optimization: Use isElementNode (nodeType === 1) fast-path instead of
// redundant instanceof Element checks. Avoids prototype chain walks and cross-realm
// instanceof failures when inspecting event path targets.
export function isInteractiveNode(node: Node | null): boolean {
  if (!node) return false;
  try {
    let curr: Node | null = node;
    if (curr.nodeType === 3) {
      curr = safeGetParentElement(curr);
    }
    if (isElementNode(curr)) {
      const el = curr as Element;
      if (isInteractiveElement(el)) {
        return true;
      }
      const parent = safeGetParentElement(el);
      if (parent && safeClosest(parent, ALL_INTERACTIVE_SELECTORS)) {
        return true;
      }
    }
  } catch {
    // Suppress errors inspecting interactive node
  }
  return false;
}

// Fast-path interactive event check. When composedPath is available and non-empty,
// iterating over path elements already inspects target and all parent ancestors.
// Returning false directly avoids a redundant call to isInteractiveNode() which
// re-traverses the DOM tree using closest().
export function isInteractiveEvent(event: Event, path?: unknown[]): boolean {
  if (!event) return false;
  try {
    const eventPath =
      path ??
      (() => {
        const composedPathFn = getUnshadowedMethod(event, 'composedPath');
        return composedPathFn
          ? (safeApply(composedPathFn, event, []) as unknown[])
          : null;
      })();
    if (Array.isArray(eventPath) && eventPath.length > 0) {
      return eventPath.some(
        (item) => isElementNode(item) && isInteractiveElement(item as Element),
      );
    }
  } catch {
    // Suppress errors checking composedPath
  }
  return isInteractiveNode(
    event.target &&
      (isElementNode(event.target) ||
        (typeof event.target === 'object' && 'nodeType' in event.target))
      ? (event.target as Node)
      : null,
  );
}

export function isModifierPressed(event: Event): boolean {
  if (!event) return false;
  try {
    if (
      (typeof MouseEvent !== 'undefined' && event instanceof MouseEvent) ||
      (typeof KeyboardEvent !== 'undefined' &&
        event instanceof KeyboardEvent) ||
      'shiftKey' in event ||
      'altKey' in event
    ) {
      const e = event as MouseEvent;
      return Boolean(e.shiftKey || e.altKey);
    }
  } catch {
    // Suppress errors checking modifier keys
  }
  return false;
}

export const SELECTION_EVENTS = new Set([
  'selectstart',
  'dragstart',
  'copy',
  'cut',
  'beforecopy',
]);

const OVERLAY_TAGS = new Set(['CANVAS', 'PICTURE', 'SVG']);

// Player wrappers must not exempt the media itself from native-menu restoration.
// Performance optimization: Use O(1) Set lookup instead of regex execution
export function isMediaContextEvent(event: Event, path?: unknown[]): boolean {
  if (event.type !== 'contextmenu') return false;
  const eventPath =
    path ??
    (() => {
      const method = getUnshadowedMethod(event, 'composedPath');
      return method ? (safeApply(method, event, []) as unknown[]) : [];
    })();
  return (
    Array.isArray(eventPath) &&
    eventPath.some((node) => {
      if (!isElementNode(node)) return false;
      const tag = safeGetTagName(node as Element);
      return tag === 'VIDEO' || tag === 'AUDIO' || tag === 'IMG';
    })
  );
}

export function findUnderlyingMedia(elements: Element[]): Element | undefined {
  return elements.find((el) => {
    const tag = safeGetTagName(el);
    return tag === 'VIDEO' || tag === 'AUDIO' || tag === 'IMG';
  });
}

// Elements stacked above the first media/text target under the pointer that should
// yield to it. Above media everything yields. Above text only empty elements do:
// an element with its own text (a link in a paragraph) is content, not a shield.
// textContent, not innerText: no forced layout on mousemove.
export function findShieldOverlays(
  elements: Element[],
  hasText = (el: Element) => safeGetTextContent(el).trim().length > 0,
): Element[] {
  const media = findUnderlyingMedia(elements);
  const target =
    media ??
    elements.find(
      (el, index) =>
        index > 0 && (OVERLAY_TAGS.has(safeGetTagName(el)) || hasText(el)),
    );
  if (!target) return [];
  const above = elements.slice(0, elements.indexOf(target));
  return media ? above : above.filter((el) => !hasText(el));
}

// elementsFromPoint stops at shadow hosts; list what is inside them first.
function expandShadowHits(
  hits: Element[],
  x: number,
  y: number,
  rootOf: (el: Element) => ShadowRoot | null | undefined,
  seen = new Set<Element>(),
): Element[] {
  const expanded: Element[] = [];
  for (const el of hits) {
    if (seen.has(el)) continue;
    seen.add(el);
    const root = rootOf(el);
    if (root) {
      const inner = safeElementsFromPoint(root, x, y);
      expanded.push(...expandShadowHits(inner, x, y, rootOf, seen));
    }
    expanded.push(el);
  }
  return expanded;
}

// A video with pointer-events:none never shows up in a hit test, so look for it
// inside the topmost element that does.
function findHiddenVideo(
  elements: Element[],
  x: number,
  y: number,
): HTMLElement | undefined {
  const top = elements[0];
  if (!top) return undefined;
  return safeQuerySelectorAll(top, 'video').find((video) => {
    if (elements.includes(video)) return false;
    const measure = getUnshadowedMethod(video, 'getBoundingClientRect');
    if (!measure) return false;
    const box = safeApply(measure, video, []) as DOMRect;
    return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
  }) as HTMLElement | undefined;
}

const unmaskTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

export function handlePageScriptMessage(
  detail: unknown,
  expectedNonce: string,
  onConfigUpdated?: (config: Settings) => void,
  onUnlock?: () => void,
): boolean {
  if (!detail || typeof detail !== 'object') return false;
  const payload = detail as {
    nonce?: unknown;
    type?: unknown;
    config?: unknown;
  };

  // Single-evaluation local variable binding prevents getter TOCTOU bypasses
  const nonce = payload.nonce;
  const type = payload.type;
  const config = payload.config;

  // Cryptographic nonce validation
  if (
    typeof expectedNonce !== 'string' ||
    expectedNonce.length === 0 ||
    typeof nonce !== 'string' ||
    nonce !== expectedNonce
  ) {
    return false;
  }

  if (type === 'UPDATE' && config) {
    const validated = validateSettings(config);
    onConfigUpdated?.(validated);
    return true;
  }

  if (type === 'UNLOCK') {
    onUnlock?.();
    return true;
  }

  return false;
}

function setupEventInterception(shouldBlockEvent: (event: Event) => boolean) {
  const origPD = Event.prototype.preventDefault;
  const origSP = Event.prototype.stopPropagation;
  const origSIP = Event.prototype.stopImmediatePropagation;

  Event.prototype.preventDefault = function (this: Event): void {
    if (!this || !isEventInstance(this) || shouldBlockEvent(this)) return;
    try {
      safeApply(origPD, this, []);
    } catch {
      // Suppress errors calling original preventDefault
    }
  };

  try {
    const origDescriptor = Object.getOwnPropertyDescriptor(
      Event.prototype,
      'returnValue',
    );
    if (origDescriptor?.configurable !== false) {
      Object.defineProperty(Event.prototype, 'returnValue', {
        get() {
          if (this && isEventInstance(this) && shouldBlockEvent(this))
            return true;
          try {
            if (origDescriptor?.get)
              return safeApply(origDescriptor.get, this, []);
          } catch {
            // Suppress errors calling original returnValue getter
          }
          return true;
        },
        set(val) {
          if (this && isEventInstance(this) && shouldBlockEvent(this)) return;
          try {
            if (origDescriptor?.set) safeApply(origDescriptor.set, this, [val]);
          } catch {
            // Suppress errors calling original returnValue setter
          }
        },
        configurable: true,
        enumerable: true,
      });
    }
  } catch {
    // Suppress errors intercepting returnValue property
  }

  Event.prototype.stopPropagation = function (this: Event): void {
    if (!this || !isEventInstance(this) || shouldBlockEvent(this)) return;
    try {
      safeApply(origSP, this, []);
    } catch {
      // Suppress errors calling original stopPropagation
    }
  };

  Event.prototype.stopImmediatePropagation = function (this: Event): void {
    if (!this || !isEventInstance(this) || shouldBlockEvent(this)) return;
    try {
      safeApply(origSIP, this, []);
    } catch {
      // Suppress errors calling original stopImmediatePropagation
    }
  };
}

const TRAPPED_HANDLER_PROPS = [
  'oncontextmenu',
  'onselectstart',
  'ondragstart',
  'oncopy',
  'oncut',
  'onbeforecopy',
];

// The accessor may live further up the chain (e.g. HTMLBodyElement inherits
// oncontextmenu from HTMLElement).
function findAccessor(
  proto: object,
  prop: string,
): PropertyDescriptor | undefined {
  for (
    let owner: object | null = proto;
    owner;
    owner = Object.getPrototypeOf(owner)
  ) {
    const descriptor = Object.getOwnPropertyDescriptor(owner, prop);
    if (descriptor) return descriptor;
  }
  return undefined;
}

function trapHandlerProperty(
  proto: object,
  prop: string,
  isForceModeActive: () => boolean,
) {
  if (Object.getOwnPropertyDescriptor(proto, prop)?.configurable === false) {
    return;
  }
  // A trap with nothing to delegate to would silently drop every handler the
  // page assigns, so skip properties this browser does not define.
  const original = findAccessor(proto, prop);
  if (!original) return;
  // Detached on purpose: both are only ever invoked through safeApply with an explicit receiver.
  /* eslint-disable-next-line @typescript-eslint/unbound-method */
  const { get: originalGet, set: originalSet } = original;
  const isSuppressed = (target: unknown) =>
    isForceModeActive() && !isInteractiveNode(target as Node);

  Object.defineProperty(proto, prop, {
    get() {
      if (isSuppressed(this)) return null;
      try {
        if (originalGet) return safeApply(originalGet, this, []);
      } catch {
        // Suppress errors calling original event getter
      }
      return undefined;
    },
    set(val) {
      // null only removes a handler, which force mode must never block.
      if (val !== null && isSuppressed(this)) return;
      try {
        if (originalSet) safeApply(originalSet, this, [val]);
      } catch {
        // Suppress errors calling original event setter
      }
    },
    configurable: true,
    enumerable: true,
  });
}

export function setupPropertyTraps(isForceModeActive: () => boolean) {
  const targets = [
    typeof Window !== 'undefined' ? Window.prototype : null,
    typeof Document !== 'undefined' ? Document.prototype : null,
    typeof HTMLElement !== 'undefined' ? HTMLElement.prototype : null,
    typeof HTMLBodyElement !== 'undefined' ? HTMLBodyElement.prototype : null,
  ].filter(Boolean) as object[];

  for (const prop of TRAPPED_HANDLER_PROPS) {
    for (const proto of targets) {
      try {
        trapHandlerProperty(proto, prop, isForceModeActive);
      } catch {
        // Suppress errors defining event handler properties
      }
    }
  }
}

if (typeof window !== 'undefined') {
  const INIT_SYMBOL = Symbol.for('__rcr_active__');
  const isAlreadyInitialized =
    typeof Event !== 'undefined' &&
    Boolean(
      (Event.prototype.preventDefault as unknown as Record<symbol, boolean>)?.[
        INIT_SYMBOL
      ],
    );

  if (!isAlreadyInitialized) {
    let activeConfig: Settings = { ...DEFAULT_SETTINGS };

    // 128-bit cryptographically secure session nonce
    const sessionNonce = getSecureRandomString();

    const channelName = `__rcr_bridge_${sessionNonce}`;

    const unlockPage = () => {
      for (const target of [
        window,
        document,
        document.documentElement,
        document.body,
      ]) {
        for (const prop of TRAPPED_HANDLER_PROPS) {
          try {
            if (target) Reflect.set(target, prop, null);
          } catch {
            // Suppress errors clearing inline event handlers
          }
        }
      }
    };

    // Listen on the unguessable private session channel
    try {
      window.addEventListener(channelName, (e: Event) => {
        try {
          const customEvent = e as CustomEvent;
          handlePageScriptMessage(
            customEvent.detail,
            sessionNonce,
            (newConfig) => {
              activeConfig = newConfig;
            },
            unlockPage,
          );
        } catch {
          // Suppress errors processing session message
        }
      });
    } catch {
      // Suppress errors listening on session channel
    }

    const sendHandshake = () => {
      try {
        window.dispatchEvent(
          new CustomEvent('__rcr_handshake__', {
            detail: { channel: channelName, nonce: sessionNonce },
          }),
        );
      } catch {
        // Suppress errors dispatching handshake event
      }
    };

    // Bidirectional handshake: respond if content script requested handshake probe
    try {
      window.addEventListener('__rcr_handshake_req__', () => {
        sendHandshake();
      });
    } catch {
      // Suppress errors adding handshake request listener
    }

    // Announce presence immediately in case content script is already listening
    sendHandshake();

    function isShieldActive(): boolean {
      return activeConfig.enabled !== false;
    }

    function isRightClickActive(): boolean {
      return isShieldActive() && activeConfig.restoreRightClick !== false;
    }

    function isSelectionActive(): boolean {
      return isShieldActive() && activeConfig.restoreSelection !== false;
    }

    function isAntiShieldActive(): boolean {
      return isShieldActive() && activeConfig.antiShield !== false;
    }

    function isForceModeActive(): boolean {
      return isShieldActive() && activeConfig.absoluteForce !== false;
    }

    function isModifierBypassActive(): boolean {
      return isShieldActive() && activeConfig.bypassModifierKey !== false;
    }

    // Hot-path optimization: Check event type and active restoration setting BEFORE
    // inspecting DOM path or running CSS selector matches via isInteractiveEvent().
    // Bypasses expensive composedPath() traversals and CSS selector evaluations when
    // features are disabled or events are non-targets.
    function shouldBlockEvent(event: Event): boolean {
      if (!event || !isShieldActive()) {
        return false;
      }

      const isContextMenu = event.type === 'contextmenu';
      const isSelection = SELECTION_EVENTS.has(event.type);

      const isRightClickTarget = isContextMenu && isRightClickActive();
      const isSelectionTarget = isSelection && isSelectionActive();
      if (!isRightClickTarget && !isSelectionTarget) {
        return false;
      }

      // Performance optimization: Evaluate composedPath once and reuse across
      // isInteractiveEvent and isMediaContextEvent to eliminate redundant array allocations
      // and DOM path traversals during high-frequency event interception.
      let path: unknown[] | undefined;
      try {
        const composedPathFn = getUnshadowedMethod(event, 'composedPath');
        if (composedPathFn) {
          const res = safeApply(composedPathFn, event, []);
          if (Array.isArray(res)) {
            path = res;
          }
        }
      } catch {
        // Suppress errors getting composedPath
      }

      if (
        isInteractiveEvent(event, path) &&
        !isMediaContextEvent(event, path) &&
        !(isContextMenu && isModifierBypassActive() && isModifierPressed(event))
      ) {
        return false;
      }

      return true;
    }

    setupEventInterception(shouldBlockEvent);
    Object.defineProperty(Event.prototype.preventDefault, INIT_SYMBOL, {
      value: true,
    });
    setupPropertyTraps(isForceModeActive);

    // Closed roots are only reachable from here; they never leave this scope.
    const closedRoots = new WeakMap<Element, ShadowRoot>();
    const origAttachShadow = Element.prototype.attachShadow;
    if (origAttachShadow) {
      Element.prototype.attachShadow = function (
        this: Element,
        init: ShadowRootInit,
      ): ShadowRoot {
        const root = safeApply(origAttachShadow, this, [init]) as ShadowRoot;
        closedRoots.set(this, root);
        return root;
      };
    }

    function applyUnmaskOverlay(
      el: HTMLElement,
      timers: WeakMap<HTMLElement, ReturnType<typeof setTimeout>>,
      pointerEvents: 'none' | 'auto' = 'none',
    ) {
      if (timers.has(el)) return;
      const style = safeGetStyle(el);
      if (!style) return;
      const prevPointerEvents = style.pointerEvents;
      const prevPriority = style.getPropertyPriority('pointer-events');

      if (pointerEvents === 'none') safeAddClass(el, 'rcr-unmasked-overlay');
      style.setProperty('pointer-events', pointerEvents, 'important');

      const timer = setTimeout(() => {
        try {
          safeRemoveClass(el, 'rcr-unmasked-overlay');
          const currentStyle = safeGetStyle(el);
          if (currentStyle) {
            if (prevPointerEvents) {
              currentStyle.setProperty(
                'pointer-events',
                prevPointerEvents,
                prevPriority,
              );
            } else {
              currentStyle.removeProperty('pointer-events');
            }
          }
          timers.delete(el);
        } catch {
          // Suppress errors restoring pointer-events
        }
      }, 1000);

      timers.set(el, timer);
    }

    function unmaskMedia(e: MouseEvent) {
      if (!isAntiShieldActive()) return;
      if (!e || typeof e.clientX !== 'number' || typeof e.clientY !== 'number')
        return;
      try {
        // Preserve buttons/editors, but allow transparent player surfaces to yield.
        // The path, unlike e.target, reaches inside open shadow roots.
        const composedPath = getUnshadowedMethod(e, 'composedPath');
        const path = composedPath
          ? (safeApply(composedPath, e, []) as unknown[])
          : [e.target];
        if (
          path.some(
            (node) =>
              isElementNode(node) && safeMatches(node, CONTROL_ELEMENTS),
          )
        )
          return;
        if (typeof document === 'undefined') return;

        const elements = expandShadowHits(
          safeElementsFromPoint(document, e.clientX, e.clientY),
          e.clientX,
          e.clientY,
          (el) => safeGetShadowRoot(el) ?? closedRoots.get(el),
        );
        // The path omits closed-root nodes, so check the topmost hit as well.
        if (elements[0] && safeClosest(elements[0], CONTROL_ELEMENTS)) return;

        const hidden = findHiddenVideo(elements, e.clientX, e.clientY);
        // Lightbox players are dialogs. A dialog yields only to its own media:
        // unmasking over page media behind a modal would break its buttons.
        const dialog =
          (path.find(
            (node) =>
              isElementNode(node) && safeMatches(node, '[role="dialog"]'),
          ) as Element | undefined) ??
          (elements[0] && safeClosest(elements[0], '[role="dialog"]'));
        if (dialog) {
          const media = hidden ?? findUnderlyingMedia(elements);
          if (!media || !safeContains(dialog, media)) return;
        }

        if (hidden) {
          applyUnmaskOverlay(hidden, unmaskTimers, 'auto');
          return;
        }
        if (elements.length <= 1) return;

        for (const el of findShieldOverlays(elements)) {
          if (el instanceof HTMLElement) applyUnmaskOverlay(el, unmaskTimers);
        }
      } catch {
        // Suppress errors during media unmasking
      }
    }

    try {
      // A contextmenu event cannot change the browser's already hit-tested target.
      // Prepare media on hover in force/modifier mode, or on secondary-button down.
      // elementsFromPoint forces layout, so hit-test at most every 50ms while hovering.
      let lastHoverUnmask = 0;
      document.addEventListener(
        'mousemove',
        (e) => {
          if (
            isForceModeActive() ||
            (isModifierBypassActive() && isModifierPressed(e))
          ) {
            const now = Date.now();
            if (now - lastHoverUnmask < 50) return;
            lastHoverUnmask = now;
            unmaskMedia(e);
          }
        },
        true,
      );
      // pointerdown too: a page that cancels it suppresses mousedown. On window,
      // so a page listener cannot stop the event before it gets here.
      const unmaskOnSecondaryDown = (e: MouseEvent) => {
        // Control-click is the other macOS secondary click.
        if (e.button === 2 || (e.button === 0 && e.ctrlKey)) unmaskMedia(e);
      };
      window.addEventListener('pointerdown', unmaskOnSecondaryDown, true);
      window.addEventListener('mousedown', unmaskOnSecondaryDown, true);
    } catch {
      // Suppress errors attaching contextmenu listener
    }
  }
}
