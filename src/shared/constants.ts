export const INTERACTIVE_CONTAINERS =
  '.ProseMirror, .monaco-editor, .html5-video-player, .video-js, .jwplayer, .plyr, [class*="ytp-"], [class*="player-"], ytd-app, [contenteditable="true"]';

export const CONTROL_ELEMENTS =
  'input, textarea, select, button, [contenteditable], [contenteditable="true"], [role="textbox"], [role="combobox"], [role="button"], [role="slider"], [role="menuitem"], canvas';

export const INTERACTIVE_ELEMENTS = `${CONTROL_ELEMENTS}, [role="dialog"]`;

export const ALL_INTERACTIVE_SELECTORS = `${INTERACTIVE_ELEMENTS}, ${INTERACTIVE_CONTAINERS}`;
