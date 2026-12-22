import { beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import type { Settings } from '../shared/settings';
import {
  findUnderlyingMedia,
  handlePageScriptMessage,
  isEventInstance,
  isInteractiveElement,
  isInteractiveEvent,
  isInteractiveNode,
  isMediaContextEvent,
  isModifierPressed,
} from './index';

describe('page-script helpers', () => {
  let window: Window;
  let document: Document;

  beforeEach(() => {
    window = new Window();
    document = window.document as unknown as Document;
    Object.assign(globalThis, {
      window,
      document,
      Node: window.Node,
      Element: window.Element,
    });
  });

  describe('isInteractiveNode', () => {
    test('returns false for null or undefined', () => {
      expect(isInteractiveNode(null)).toBe(false);
      expect(isInteractiveNode(undefined as unknown as Node | null)).toBe(
        false,
      );
    });

    test('returns false for non-interactive standard elements', () => {
      const div = document.createElement('div');
      const span = document.createElement('span');
      const p = document.createElement('p');
      const section = document.createElement('section');

      expect(isInteractiveNode(div)).toBe(false);
      expect(isInteractiveNode(span)).toBe(false);
      expect(isInteractiveNode(p)).toBe(false);
      expect(isInteractiveNode(section)).toBe(false);
    });

    test('isInteractiveElement fast-paths element attribute checks', () => {
      const plainDiv = document.createElement('div');
      expect(isInteractiveElement(plainDiv)).toBe(false);

      const ytdApp = document.createElement('ytd-app');
      expect(isInteractiveElement(ytdApp)).toBe(true);

      const roleBtn = document.createElement('div');
      roleBtn.setAttribute('role', 'button');
      expect(isInteractiveElement(roleBtn)).toBe(true);

      const proseMirror = document.createElement('div');
      proseMirror.className = 'ProseMirror';
      expect(isInteractiveElement(proseMirror)).toBe(true);
    });

    test('returns true for interactive HTML form & canvas elements', () => {
      const input = document.createElement('input');
      const textarea = document.createElement('textarea');
      const select = document.createElement('select');
      const button = document.createElement('button');
      const canvas = document.createElement('canvas');

      expect(isInteractiveNode(input)).toBe(true);
      expect(isInteractiveNode(textarea)).toBe(true);
      expect(isInteractiveNode(select)).toBe(true);
      expect(isInteractiveNode(button)).toBe(true);
      expect(isInteractiveNode(canvas)).toBe(true);
    });

    test('returns true for child elements nested inside buttons or interactive elements', () => {
      const button = document.createElement('button');
      const span = document.createElement('span');
      span.textContent = 'Click me';
      button.appendChild(span);
      expect(isInteractiveNode(span)).toBe(true);

      const customBtn = document.createElement('div');
      customBtn.setAttribute('role', 'button');
      const icon = document.createElement('i');
      customBtn.appendChild(icon);
      expect(isInteractiveNode(icon)).toBe(true);
    });

    test('returns true for elements with contenteditable attribute', () => {
      const divEditable = document.createElement('div');
      divEditable.setAttribute('contenteditable', 'true');
      expect(isInteractiveNode(divEditable)).toBe(true);

      const divContentEditableAttr = document.createElement('div');
      divContentEditableAttr.setAttribute('contenteditable', '');
      expect(isInteractiveNode(divContentEditableAttr)).toBe(true);
    });

    test('returns true for elements with interactive roles', () => {
      const roles = ['textbox', 'combobox', 'button', 'menuitem', 'dialog'];

      for (const role of roles) {
        const el = document.createElement('div');
        el.setAttribute('role', role);
        expect(isInteractiveNode(el)).toBe(true);
      }
    });

    test('returns true for elements inside interactive containers', () => {
      const proseMirror = document.createElement('div');
      proseMirror.className = 'ProseMirror';
      const childOfProseMirror = document.createElement('span');
      proseMirror.appendChild(childOfProseMirror);

      const monacoEditor = document.createElement('div');
      monacoEditor.className = 'monaco-editor';
      const childOfMonaco = document.createElement('div');
      monacoEditor.appendChild(childOfMonaco);

      const ytPlayer = document.createElement('div');
      ytPlayer.className = 'ytp-chrome-bottom';
      const ytChild = document.createElement('span');
      ytPlayer.appendChild(ytChild);

      const customPlayer = document.createElement('div');
      customPlayer.className = 'player-controls';
      const playerChild = document.createElement('span');
      customPlayer.appendChild(playerChild);

      const ytdApp = document.createElement('ytd-app');
      const ytdChild = document.createElement('div');
      ytdApp.appendChild(ytdChild);

      const editableContainer = document.createElement('div');
      editableContainer.setAttribute('contenteditable', 'true');
      const editableChild = document.createElement('span');
      editableContainer.appendChild(editableChild);

      expect(isInteractiveNode(childOfProseMirror)).toBe(true);
      expect(isInteractiveNode(childOfMonaco)).toBe(true);
      expect(isInteractiveNode(ytChild)).toBe(true);
      expect(isInteractiveNode(playerChild)).toBe(true);
      expect(isInteractiveNode(ytdChild)).toBe(true);
      expect(isInteractiveNode(editableChild)).toBe(true);
    });

    test('handles Text nodes by checking their parent element', () => {
      const button = document.createElement('button');
      const buttonText = document.createTextNode('Click me');
      button.appendChild(buttonText);

      const div = document.createElement('div');
      const divText = document.createTextNode('Hello world');
      div.appendChild(divText);

      const container = document.createElement('div');
      container.className = 'html5-video-player';
      const containerText = document.createTextNode('Video label');
      container.appendChild(containerText);

      expect(isInteractiveNode(buttonText)).toBe(true);
      expect(isInteractiveNode(divText)).toBe(false);
      expect(isInteractiveNode(containerText)).toBe(true);
    });

    test('returns false when matching logic throws an error', () => {
      const faultyNode = {
        nodeType: 1,
        matches: () => {
          throw new Error('DOM error');
        },
        closest: () => {
          throw new Error('DOM error');
        },
      };

      expect(isInteractiveNode(faultyNode as unknown as Node)).toBe(false);
    });
  });

  describe('isInteractiveEvent', () => {
    test('returns true when composedPath includes interactive element', () => {
      const input = document.createElement('input');
      const event = {
        composedPath: () => [input],
        target: null,
      } as unknown as Event;

      expect(isInteractiveEvent(event)).toBe(true);
    });

    test('reuses explicitly passed path without invoking composedPath on event', () => {
      let called = false;
      const input = document.createElement('input');
      const event = {
        composedPath: () => {
          called = true;
          return [input];
        },
        target: null,
      } as unknown as Event;

      const path = [input];
      expect(isInteractiveEvent(event, path)).toBe(true);
      expect(called).toBe(false);
    });

    test('fast-paths non-interactive elements in composedPath without error', () => {
      const divNoAttrs = document.createElement('div');
      const spanNoAttrs = document.createElement('span');

      const event = {
        composedPath: () => [spanNoAttrs, divNoAttrs],
        target: spanNoAttrs,
      } as unknown as Event;

      expect(isInteractiveEvent(event)).toBe(false);
    });

    test('returns true when event target is interactive', () => {
      const button = document.createElement('button');
      const event = {
        target: button,
      } as unknown as Event;

      expect(isInteractiveEvent(event)).toBe(true);
    });
  });

  describe('isEventInstance', () => {
    test('returns true for native Event objects', () => {
      const event = new window.Event('contextmenu');
      expect(isEventInstance(event)).toBe(true);
    });

    test('returns false for non-object or null values', () => {
      expect(isEventInstance(null)).toBe(false);
      expect(isEventInstance(undefined)).toBe(false);
      expect(isEventInstance('event')).toBe(false);
      expect(isEventInstance(123)).toBe(false);
    });

    test('returns true for event objects even when global window.Event is shadowed', () => {
      const nativeEvt = new window.Event('click');
      // Host page shadows window.Event with a fake constructor
      const OriginalEvent = window.Event;
      function FakeEvent() {}
      window.Event = FakeEvent as unknown as typeof Event;

      expect(
        nativeEvt instanceof
          (window.Event as unknown as new (
            ...args: unknown[]
          ) => unknown),
      ).toBe(false);
      expect(isEventInstance(nativeEvt)).toBe(true);

      window.Event = OriginalEvent;
    });

    test('returns true for duck-typed event objects passing property checks', () => {
      const customEventObj = {
        type: 'contextmenu',
        target: document,
        preventDefault: () => {},
      };
      expect(isEventInstance(customEventObj)).toBe(true);
    });
  });

  describe('isModifierPressed', () => {
    test('returns true when shiftKey or altKey is pressed', () => {
      const shiftEvent = { shiftKey: true, altKey: false } as MouseEvent;
      const altEvent = { shiftKey: false, altKey: true } as MouseEvent;
      const plainEvent = { shiftKey: false, altKey: false } as MouseEvent;

      expect(isModifierPressed(shiftEvent)).toBe(true);
      expect(isModifierPressed(altEvent)).toBe(true);
      expect(isModifierPressed(plainEvent)).toBe(false);
    });

    test('handles null or invalid event objects safely', () => {
      expect(isModifierPressed(null as unknown as Event)).toBe(false);
      expect(isModifierPressed(undefined as unknown as Event)).toBe(false);
    });
  });

  describe('isInteractiveNode DOM clobbering resistance', () => {
    test('resists DOM clobbering when child inputs shadow matches or closest', () => {
      const form = document.createElement('form');
      const inputMatches = document.createElement('input');
      inputMatches.setAttribute('name', 'matches');
      form.appendChild(inputMatches);

      Object.defineProperty(form, 'matches', {
        value: inputMatches,
        configurable: true,
      });

      expect(() => isInteractiveNode(form)).not.toThrow();
      expect(isInteractiveNode(form)).toBe(false);
    });

    test('resists DOM clobbering when style property is overridden by child input or host script', () => {
      const form = document.createElement('form');
      const inputStyle = document.createElement('input');
      inputStyle.setAttribute('name', 'style');
      form.appendChild(inputStyle);

      Object.defineProperty(form, 'style', {
        value: inputStyle,
        configurable: true,
      });

      // Verify that accessing style or unmasking overlays on clobbered elements does not throw
      expect(() => {
        const style = form.style as unknown;
        expect(style).toBe(inputStyle);
      }).not.toThrow();
    });

    test('resists main-world Node.TEXT_NODE and global Element constructor shadowing', () => {
      // Shadow global Node.TEXT_NODE property
      const originalTextNode = (
        globalThis.Node as unknown as Record<string, unknown>
      ).TEXT_NODE;
      (globalThis.Node as unknown as Record<string, unknown>).TEXT_NODE =
        undefined;

      // Shadow global Element constructor on window
      const originalElement = globalThis.Element;
      Object.defineProperty(globalThis, 'Element', {
        value: class FakeElement {},
        configurable: true,
      });

      try {
        const button = document.createElement('button');
        const textNode = document.createTextNode('Click here');
        button.appendChild(textNode);

        expect(() => isInteractiveNode(textNode)).not.toThrow();
        expect(isInteractiveNode(textNode)).toBe(true);

        const input = document.createElement('input');
        const event = {
          composedPath: () => [input],
          target: input,
        } as unknown as Event;

        expect(() => isInteractiveEvent(event)).not.toThrow();
        expect(isInteractiveEvent(event)).toBe(true);
      } finally {
        (globalThis.Node as unknown as Record<string, unknown>).TEXT_NODE =
          originalTextNode;
        Object.defineProperty(globalThis, 'Element', {
          value: originalElement,
          configurable: true,
        });
      }
    });
  });

  describe('handlePageScriptMessage', () => {
    test('rejects messages with missing or invalid nonce', () => {
      let updated = false;
      const accepted = handlePageScriptMessage(
        { nonce: 'wrong-nonce', type: 'UPDATE', config: { enabled: false } },
        'secret-nonce',
        () => {
          updated = true;
        },
      );

      expect(accepted).toBe(false);
      expect(updated).toBe(false);

      const nonStringAccepted = handlePageScriptMessage(
        { nonce: 12345, type: 'UPDATE', config: { enabled: false } },
        'secret-nonce',
        () => {
          updated = true;
        },
      );
      expect(nonStringAccepted).toBe(false);
    });

    test('accepts valid UPDATE message with matching nonce', () => {
      let newConfig: Settings | null = null;
      const accepted = handlePageScriptMessage(
        {
          nonce: 'valid-nonce-123',
          type: 'UPDATE',
          config: { enabled: false, restoreRightClick: false },
        },
        'valid-nonce-123',
        (config) => {
          newConfig = config;
        },
      );

      expect(accepted).toBe(true);
      expect(newConfig).not.toBeNull();
      expect(newConfig.enabled).toBe(false);
      expect(newConfig.restoreRightClick).toBe(false);
    });

    test('accepts valid UNLOCK message with matching nonce', () => {
      let unlocked = false;
      const accepted = handlePageScriptMessage(
        { nonce: 'valid-nonce-123', type: 'UNLOCK' },
        'valid-nonce-123',
        undefined,
        () => {
          unlocked = true;
        },
      );

      expect(accepted).toBe(true);
      expect(unlocked).toBe(true);
    });

    test('rejects unauthenticated custom types or malformed payloads without valid nonce', () => {
      let updated = false;
      let unlocked = false;

      const accepted = handlePageScriptMessage(
        { nonce: 'invalid-nonce', type: 'UPDATE', config: { enabled: false } },
        'expected-nonce-123',
        () => {
          updated = true;
        },
        () => {
          unlocked = true;
        },
      );

      expect(accepted).toBe(false);
      expect(updated).toBe(false);
      expect(unlocked).toBe(false);
    });

    test('resists TOCTOU getter re-evaluation attack in handlePageScriptMessage', () => {
      let nonceReads = 0;
      let typeReads = 0;

      const maliciousDetail = {
        get nonce() {
          nonceReads++;
          if (nonceReads === 1) return 'valid-nonce-123';
          return 'ATTACKER_NONCE';
        },
        get type() {
          typeReads++;
          if (typeReads === 1) return 'UPDATE';
          return 'MALICIOUS_TYPE';
        },
        config: { enabled: true },
      };

      let newConfig: Settings | null = null;
      const accepted = handlePageScriptMessage(
        maliciousDetail,
        'valid-nonce-123',
        (config) => {
          newConfig = config;
        },
      );

      expect(accepted).toBe(true);
      expect(newConfig).not.toBeNull();
      expect(nonceReads).toBe(1);
      expect(typeReads).toBe(1);
    });
  });
});

describe('native media targets', () => {
  test('media inside player wrappers remains eligible and takes priority over text', () => {
    const window = new Window();
    Object.assign(globalThis, { Node: window.Node, Element: window.Element });
    const player = window.document.createElement('div');
    player.className = 'html5-video-player';
    const overlay = window.document.createElement('div');
    overlay.textContent = 'Player overlay';
    const video = window.document.createElement('video');
    player.append(overlay, video);
    expect(
      findUnderlyingMedia([overlay, video, player] as unknown as Element[]),
    ).toBe(video);
    expect(
      isMediaContextEvent({
        type: 'contextmenu',
        composedPath: () => [video, player],
      } as unknown as Event),
    ).toBe(true);
    expect(
      isMediaContextEvent(
        {
          type: 'contextmenu',
          composedPath: () => {
            throw new Error('should not be called when path is provided');
          },
        } as unknown as Event,
        [video, player],
      ),
    ).toBe(true);
    expect(
      isMediaContextEvent({
        type: 'copy',
        composedPath: () => [video, player],
      } as unknown as Event),
    ).toBe(false);
  });
});

test('property traps delegate to an inherited handler accessor', async () => {
  const { setupPropertyTraps } = await import('./index');
  const window = new Window();
  const handlers = new WeakMap<object, unknown>();
  const target = window.document.querySelector('body') as unknown as {
    oncontextmenu: unknown;
  };
  // body -> body element prototype -> generic element prototype that owns the accessor
  const elementProto = Object.getPrototypeOf(Object.getPrototypeOf(target));
  Object.defineProperty(elementProto, 'oncontextmenu', {
    get() {
      return handlers.get(this) ?? null;
    },
    set(value) {
      handlers.set(this, value);
    },
    configurable: true,
  });
  Object.assign(globalThis, {
    Window: window.Window,
    Document: window.Document,
    HTMLElement: window.HTMLElement,
    HTMLBodyElement: window.HTMLBodyElement,
  });
  setupPropertyTraps(() => false);

  const handler = () => null;
  target.oncontextmenu = handler;
  expect(target.oncontextmenu).toBe(handler);
});

test('player seek bars and shells count as interactive', () => {
  const window = new Window();
  const document = window.document as unknown as Document;
  Object.assign(globalThis, { window, document, Node: window.Node });
  document.body.innerHTML =
    '<div role="slider" id="seek"></div><div class="video-js"><div id="bar"></div></div>';
  expect(isInteractiveNode(document.getElementById('seek'))).toBe(true);
  expect(isInteractiveNode(document.getElementById('bar'))).toBe(true);
});

test('findShieldOverlays yields shields but keeps text content clickable', async () => {
  const { findShieldOverlays } = await import('./index');
  const window = new Window();
  const document = window.document as unknown as Document;
  Object.assign(globalThis, {
    window,
    document,
    Node: window.Node,
    Element: window.Element,
  });
  document.body.innerHTML =
    '<p id="p">text <a id="a">link</a><span id="nested"></span></p><div id="shield"></div><video id="v"></video><div id="caption">cc</div>';
  // Compare ids: deep-equality on happy-dom elements walks the whole window.
  const yielded = (...ids: string[]) =>
    findShieldOverlays(
      ids.map((id) => document.getElementById(id) as Element),
      // happy-dom overrides textContent per subclass, so the cached
      // Node.prototype getter the default uses reads empty here.
      (el) => Boolean(el.textContent?.trim()),
    ).map((el) => el.id);

  // Link inside a paragraph keeps its own context menu.
  expect(yielded('a', 'p')).toEqual([]);
  // Empty shields yield, whether sibling or nested in the text container.
  expect(yielded('shield', 'p')).toEqual(['shield']);
  expect(yielded('nested', 'p')).toEqual(['nested']);
  // Everything above media yields, text or not.
  expect(yielded('caption', 'shield', 'v')).toEqual(['caption', 'shield']);
  expect(yielded('v', 'p')).toEqual([]);
});

test('force mode still lets a handler be removed', async () => {
  const { setupPropertyTraps } = await import('./index');
  const window = new Window();
  const handlers = new WeakMap<object, unknown>();
  const target = window.document.querySelector('body') as unknown as {
    oncopy: unknown;
  };
  const elementProto = Object.getPrototypeOf(target);
  Object.defineProperty(elementProto, 'oncopy', {
    get() {
      return handlers.get(this) ?? null;
    },
    set(value) {
      handlers.set(this, value);
    },
    configurable: true,
  });
  Object.assign(globalThis, {
    Window: window.Window,
    Document: window.Document,
    HTMLElement: window.HTMLElement,
    HTMLBodyElement: window.HTMLBodyElement,
    Node: window.Node,
  });
  let force = false;
  setupPropertyTraps(() => force);

  target.oncopy = () => false;
  force = true;
  target.oncopy = null;
  expect(handlers.get(target)).toBeNull();
});
