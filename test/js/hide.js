const r = window.require('@electron/remote');
const hide = (w) => { w.setOpacity(0); w.setIgnoreMouseEvents(true); };
r.BrowserWindow.getAllWindows().forEach(hide);
r.app.on('browser-window-created', (e, w) => hide(w));
return r.BrowserWindow.getAllWindows().map((w) => w.getOpacity());
