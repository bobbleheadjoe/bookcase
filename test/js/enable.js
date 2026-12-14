for (let i = 0; i < 60 && !(window.app && app.workspace); i++) await new Promise((r) => setTimeout(r, 500));
await new Promise((r) => app.workspace.onLayoutReady(r));
if (!app.plugins.isEnabled()) await app.plugins.setEnable(true);
for (let i = 0; i < 60 && !app.plugins.plugins['bookcase']; i++) await new Promise((r) => setTimeout(r, 500));
document.querySelectorAll('.modal-container').forEach((m) => m.remove());
return { vault: app.vault.getName(), version: window.require('electron').ipcRenderer.sendSync('version'), loaded: !!app.plugins.plugins['bookcase'], notes: app.vault.getMarkdownFiles().length, bases: app.internalPlugins.getEnabledPluginById?.('bases') ? true : app.internalPlugins.plugins.bases?.enabled };
