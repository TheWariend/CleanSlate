/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export const CLEANSLATE_PLUGINS_STYLES = `
.cleanSlate-plugins { height:100%;min-height:0;overflow:hidden;--plugin-muted:var(--vscode-descriptionForeground);--plugin-border:color-mix(in srgb,var(--vscode-foreground) 10%,transparent); }
.cleanSlate-plugins * { box-sizing:border-box; }
.cleanSlate-plugins button,.cleanSlate-plugins input,.cleanSlate-plugins textarea { font:inherit; }
.cleanSlate-plugins button { color:inherit;cursor:pointer; }
.cleanSlate-plugins button:focus-visible,.cleanSlate-plugins input:focus-visible,.cleanSlate-plugins textarea:focus-visible { outline:2px solid var(--vscode-focusBorder);outline-offset:3px; }
.cleanSlate-customize { position:relative;display:flex;height:100%;min-height:0;color:var(--vscode-foreground);font-size:14px;background:var(--vscode-editor-background);container-type:inline-size; }
.cleanSlate-customize-main { flex:1;min-width:0;overflow:auto;padding:40px clamp(28px,5vw,96px) 80px;scrollbar-width:thin;scrollbar-color:var(--vscode-scrollbarSlider-background,rgba(121,121,121,.4)) transparent; }
.cleanSlate-plugins-header { display:flex;align-items:center;justify-content:space-between;gap:24px;flex-wrap:wrap; }
.cleanSlate-plugins-header h1 { margin:0;font-size:27px;font-weight:550;letter-spacing:-.035em;line-height:40px; }
.cleanSlate-plugins-toolbar { display:flex;align-items:center;gap:12px;position:relative; }
.cleanSlate-plugin-search { display:flex;align-items:center;gap:8px;width:260px;height:36px;border:1px solid var(--plugin-border);border-radius:999px;padding:0 14px;color:var(--plugin-muted); }
.cleanSlate-plugin-search input { width:100%;min-width:0;color:var(--vscode-foreground);background:transparent;border:0;outline:none!important;font-size:13px; }
.cleanSlate-plugin-search:focus-within { border-color:var(--vscode-focusBorder); }
.cleanSlate-plugin-icon-button { display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;width:30px;height:30px;padding:0;border:0;background:transparent;color:var(--plugin-muted);border-radius:7px; }
.cleanSlate-plugin-icon-button:hover { background:var(--vscode-list-hoverBackground); }
.cleanSlate-plugin-icon-button .codicon { font-size:17px; }
.cleanSlate-plugin-add { display:flex;align-items:center;gap:8px;height:36px;padding:0 15px;border:0;border-radius:999px;color:var(--vscode-editor-background)!important;background:var(--vscode-foreground);font-size:13px!important; }
.cleanSlate-plugin-add:disabled { opacity:.5;cursor:default; }
.cleanSlate-plugins-subtitle { margin:8px 0 24px;font-size:15px;color:var(--plugin-muted);line-height:1.5; }
.cleanSlate-plugins-tabs { display:flex;gap:6px;align-items:center;margin-bottom:26px; }
.cleanSlate-plugins-tabs button { padding:10px 18px;border:0;border-radius:999px;background:transparent;color:var(--plugin-muted);font-size:14px; }
.cleanSlate-plugins-tabs button[aria-selected="true"] { color:var(--vscode-foreground);background:color-mix(in srgb,var(--vscode-foreground) 9%,transparent); }
.cleanSlate-plugins-section { margin:0 0 34px; }
.cleanSlate-plugins-section h2 { margin:0 0 22px;font-size:17px;font-weight:550;letter-spacing:-.015em; }
.cleanSlate-plugins-grid { display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:48px;row-gap:12px; }
.cleanSlate-plugin-row { display:flex;align-items:center;gap:13px;min-width:0;min-height:68px; }
.cleanSlate-plugin-info { display:flex;align-items:center;align-self:stretch;gap:13px;min-width:0;flex:1;margin-inline:-8px;padding:4px 8px;border:0;border-radius:8px;background:transparent;text-align:left; }
.cleanSlate-plugin-info:hover { background:var(--vscode-list-hoverBackground); }
.cleanSlate-plugin-logo { display:grid;place-items:center;width:40px;height:40px;flex:0 0 40px;overflow:hidden;border:1px solid var(--plugin-border);border-radius:11px;background:var(--vscode-editor-background);color:var(--vscode-foreground); }
.cleanSlate-plugin-logo img { width:28px;height:28px;object-fit:contain;border-radius:7px; }
.cleanSlate-plugin-logo .codicon { font-size:24px; }
.cleanSlate-plugin-logo.brand-monochrome img { filter:var(--plugin-logo-filter,none); }
.vs-dark .brand-monochrome img,.hc-black .brand-monochrome img { filter:invert(1); }
@media (prefers-color-scheme:dark) { .cleanSlate-plugins .brand-monochrome img { filter:invert(1); } }
.cleanSlate-plugin-copy { display:flex;flex-direction:column;gap:6px;min-width:0; }
.cleanSlate-plugin-copy strong { font-size:15px;font-weight:500;line-height:1.2;overflow:hidden;text-overflow:ellipsis;white-space:nowrap; }
.cleanSlate-plugin-copy small { color:var(--plugin-muted);font-size:13px;line-height:1.4;overflow:hidden;text-overflow:ellipsis;white-space:nowrap; }
.cleanSlate-plugin-info .connection-dot { width:6px;height:6px;flex:none;margin-inline-start:auto;margin-inline-end:3px;border-radius:50%;background:var(--vscode-testing-iconPassed,#65b687); }
.cleanSlate-plugin-skeleton { position:relative;display:block;overflow:hidden;border-radius:4px;background:color-mix(in srgb,var(--vscode-foreground) 7%,transparent); }
.cleanSlate-plugin-skeleton::after { content:'';position:absolute;inset:0;background:linear-gradient(90deg,transparent,color-mix(in srgb,var(--vscode-foreground) 12%,transparent),transparent);transform:translateX(-100%);animation:cleanSlatePluginShimmer 1.5s ease-in-out infinite; }
.cleanSlate-plugin-skeleton-icon { width:40px;height:40px;flex:0 0 40px;border-radius:11px; }
.cleanSlate-plugin-skeleton-copy { display:flex;flex-direction:column;gap:10px;flex:1;min-width:0; }
.cleanSlate-plugin-skeleton-title { width:45%;max-width:150px;height:12px; }
.cleanSlate-plugin-skeleton-description { width:85%;height:10px; }
.cleanSlate-plugin-skeleton-row:nth-child(even) .cleanSlate-plugin-skeleton-title { width:60%; }
.cleanSlate-plugin-skeleton-row:nth-child(even) .cleanSlate-plugin-skeleton-description { width:70%; }
@keyframes cleanSlatePluginShimmer { to { transform:translateX(100%); } }
@media (prefers-reduced-motion:reduce) { .cleanSlate-plugin-skeleton::after { animation:none; } }
.monaco-reduce-motion .cleanSlate-plugin-skeleton::after { animation:none; }
.cleanSlate-plugins-status { margin:0 0 20px;line-height:1.6;font-size:12px;color:var(--plugin-muted);overflow-wrap:anywhere; }
.cleanSlate-plugins-status:empty { display:none; }
.cleanSlate-plugins-status.is-loading { position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap; }
.cleanSlate-plugins-status.error { padding:12px 14px;margin-bottom:20px;border:1px solid var(--vscode-inputValidation-errorBorder);border-radius:8px;color:var(--vscode-errorForeground); }
.cleanSlate-plugins-empty { padding:48px 0;text-align:center;color:var(--plugin-muted);line-height:1.7; }
.cleanSlate-plugin-menu { position:absolute;right:0;top:44px;z-index:4;min-width:190px;padding:6px;background:var(--vscode-editorWidget-background,var(--vscode-editor-background));border:1px solid var(--plugin-border);border-radius:14px;box-shadow:0 12px 36px #0003,0 2px 6px #0001; }
.cleanSlate-plugin-menu button { display:block;width:100%;padding:10px 12px;text-align:left;border:0;border-radius:6px;background:transparent;font-size:13px; }
.cleanSlate-plugin-menu button:hover { background:var(--vscode-list-hoverBackground); }
.cleanSlate-plugin-dialog-backdrop { position:absolute;inset:0;z-index:6;display:grid;place-items:center;padding:24px;background:rgba(0,0,0,.35);backdrop-filter:blur(2px); }
.cleanSlate-plugin-dialog { width:min(480px,100%);max-height:100%;overflow:auto;scrollbar-width:thin;background:var(--vscode-editorWidget-background,var(--vscode-editor-background));border:1px solid var(--plugin-border);border-radius:16px;padding:24px;box-shadow:0 20px 64px rgba(0,0,0,.24),0 4px 14px rgba(0,0,0,.12);animation:cleanSlatePluginDialogIn 140ms ease-out; }
.cleanSlate-plugin-dialog-header { display:flex;align-items:center;gap:10px;margin-bottom:12px; }
.cleanSlate-plugin-dialog-header h2 { flex:1;min-width:0;margin:0;font-size:20px;line-height:28px;font-weight:550;letter-spacing:-.025em; }
.cleanSlate-plugin-dialog-header .cleanSlate-plugin-logo { width:32px;height:32px;flex-basis:32px;border:0;border-radius:8px;background:color-mix(in srgb,var(--vscode-foreground) 5%,transparent); }
.cleanSlate-plugin-dialog-header .cleanSlate-plugin-logo img { width:22px;height:22px; }
.cleanSlate-plugin-dialog-header .cleanSlate-plugin-logo .codicon { font-size:18px; }
.cleanSlate-plugin-dialog-header .cleanSlate-plugin-icon-button { margin-right:-6px; }
.cleanSlate-plugin-dialog p { color:var(--plugin-muted);font-size:13px;line-height:1.5;margin:0 0 22px; }
.cleanSlate-plugin-dialog dl { display:grid;grid-template-columns:100px minmax(0,1fr);gap:12px;font-size:12px;margin:20px 0; }
.cleanSlate-plugin-dialog dt { color:var(--plugin-muted); }
.cleanSlate-plugin-dialog dd { margin:0;overflow-wrap:anywhere; }
.cleanSlate-plugin-form { display:flex;flex-direction:column;gap:16px; }
.cleanSlate-plugin-field { display:flex;flex-direction:column;gap:6px;font-size:12px;line-height:18px;font-weight:500; }
.cleanSlate-plugin-field input,.cleanSlate-plugin-field textarea { width:100%;min-height:38px;padding:9px 11px;border:1px solid var(--plugin-border);border-radius:9px;color:var(--vscode-input-foreground);background:var(--vscode-input-background);font-size:13px;line-height:18px;font-weight:400;outline:none!important;transition:border-color 120ms ease,box-shadow 120ms ease; }
.cleanSlate-plugin-field input::placeholder,.cleanSlate-plugin-field textarea::placeholder { color:var(--vscode-input-placeholderForeground,var(--plugin-muted));font-weight:400; }
.cleanSlate-plugin-field input:hover,.cleanSlate-plugin-field textarea:hover { border-color:color-mix(in srgb,var(--vscode-foreground) 20%,transparent); }
.cleanSlate-plugin-field input:focus,.cleanSlate-plugin-field textarea:focus { border-color:var(--vscode-focusBorder);box-shadow:0 0 0 2px color-mix(in srgb,var(--vscode-focusBorder) 14%,transparent); }
.cleanSlate-plugin-field textarea { min-height:112px;resize:vertical; }
.cleanSlate-plugin-checkbox { display:flex;align-items:center;gap:8px;color:var(--plugin-muted);font-size:12px;line-height:18px;cursor:pointer; }
.cleanSlate-plugin-checkbox input { width:15px;height:15px;margin:0;accent-color:var(--vscode-foreground); }
.cleanSlate-plugin-dialog-actions { display:flex;justify-content:flex-end;gap:8px;margin-top:4px;flex-wrap:wrap; }
.cleanSlate-plugin-dialog-actions button { min-height:36px; }
.cleanSlate-plugin-dialog button:focus-visible { outline:1px solid var(--vscode-focusBorder)!important;outline-offset:2px; }
.cleanSlate-plugin-secondary { padding:9px 15px;border:1px solid var(--plugin-border);border-radius:999px;background:transparent;font-size:13px!important; }
.cleanSlate-plugin-dialog [role="alert"] { margin:14px 0 0;color:var(--vscode-errorForeground);font-size:12px;line-height:1.5; }
.cleanSlate-plugin-dialog [role="alert"]:empty { display:none; }
@keyframes cleanSlatePluginDialogIn { from { opacity:0;transform:translateY(5px) scale(.99); } to { opacity:1;transform:translateY(0) scale(1); } }
@media (prefers-reduced-motion:reduce) { .cleanSlate-plugin-dialog { animation:none; }.cleanSlate-plugin-field input,.cleanSlate-plugin-field textarea { transition:none; } }
.monaco-reduce-motion .cleanSlate-plugin-dialog { animation:none; }
@media (prefers-reduced-transparency:reduce) { .cleanSlate-plugin-dialog-backdrop { backdrop-filter:none;background:rgba(0,0,0,.5); } }
@media (max-width:520px) { .cleanSlate-plugin-dialog-backdrop { padding:12px; }.cleanSlate-plugin-dialog { padding:20px; } }
.cleanSlate-plugin-dialog .cleanSlate-plugin-state { display:inline-flex;margin:0 0 18px;padding:5px 9px;border-radius:6px;background:var(--vscode-input-background);font-size:11px;color:var(--plugin-muted); }
.cleanSlate-plugin-detail { max-width:832px;margin:0 auto;color:var(--vscode-foreground); }
.cleanSlate-plugin-detail p { margin:0;color:var(--plugin-muted);font-size:13px;line-height:1.55;overflow-wrap:anywhere; }
.cleanSlate-plugin-detail-back,.cleanSlate-plugin-detail-link,.cleanSlate-plugin-detail-button {
	display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:32px;padding:5px 10px;
	border:1px solid transparent;border-radius:7px;background:transparent;font-size:13px!important;line-height:18px;
}
.cleanSlate-plugin-detail-back { margin:0 0 20px -10px;color:var(--plugin-muted)!important; }
.cleanSlate-plugin-detail-link { color:var(--plugin-muted)!important; }
.cleanSlate-plugin-detail-button { border-color:var(--plugin-border);background:color-mix(in srgb,var(--vscode-foreground) 4%,transparent); }
.cleanSlate-plugin-detail-button.is-primary { background:var(--vscode-foreground);color:var(--vscode-editor-background)!important; }
.cleanSlate-plugin-detail-back:hover,.cleanSlate-plugin-detail-link:hover,.cleanSlate-plugin-detail-button:hover:not(.is-primary) { background:var(--vscode-list-hoverBackground); }
.cleanSlate-plugin-detail-button.is-primary:hover { background:color-mix(in srgb,var(--vscode-foreground) 88%,var(--vscode-editor-background)); }
.cleanSlate-plugin-detail button:disabled { opacity:.55;cursor:default; }
.cleanSlate-plugins .cleanSlate-plugin-info:focus-visible,.cleanSlate-plugins .cleanSlate-plugin-detail button:focus-visible { outline:2px solid var(--vscode-focusBorder)!important;outline-offset:2px; }
.cleanSlate-plugin-detail-header { display:flex;align-items:center;justify-content:space-between;gap:16px 32px;padding-bottom:24px;border-bottom:1px solid var(--plugin-border); }
.cleanSlate-plugin-detail-identity { display:flex;align-items:center;gap:14px;flex:1;min-width:0; }
.cleanSlate-plugin-detail-identity .cleanSlate-plugin-logo { width:56px;height:56px;flex-basis:56px;border-radius:14px; }
.cleanSlate-plugin-detail-identity .cleanSlate-plugin-logo img { width:36px;height:36px; }
.cleanSlate-plugin-detail-intro { min-width:0; }
.cleanSlate-plugin-detail-intro h1 { margin:0;font-size:26px;font-weight:550;letter-spacing:-.025em;line-height:1.18;overflow-wrap:anywhere; }
.cleanSlate-plugin-detail-intro h1[tabindex="-1"]:focus { outline:none!important; }
.cleanSlate-plugin-detail-intro p { margin-top:5px; }
.cleanSlate-plugin-detail-controls,.cleanSlate-plugin-detail-actions { display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:8px;min-width:0; }
.cleanSlate-plugin-detail-controls { flex:none;max-width:55%;gap:8px 14px; }
.cleanSlate-plugin-detail-state { display:flex;flex-direction:column;align-items:flex-start;gap:3px;min-width:0;overflow-wrap:anywhere; }
.cleanSlate-plugin-detail-status { display:flex;align-items:flex-start;gap:7px;font-size:12px;line-height:16px;color:var(--plugin-muted); }
.cleanSlate-plugin-detail-dot { width:6px;height:6px;flex:0 0 6px;margin-block-start:5px;border-radius:50%;background:var(--plugin-muted); }
.cleanSlate-plugin-detail-account { color:var(--vscode-foreground); }
.cleanSlate-plugin-detail-state > small { margin-inline-start:13px; }
.cleanSlate-plugin-detail-dot.connected { background:var(--vscode-testing-iconPassed,#65b687); }
.cleanSlate-plugin-detail-dot.error { background:var(--vscode-errorForeground); }
.cleanSlate-plugin-detail-connection { width:min(100%,420px); }
.cleanSlate-plugin-detail-shop { display:flex;align-items:flex-end;flex-wrap:wrap;gap:6px 8px; }
.cleanSlate-plugin-detail-shop .cleanSlate-plugin-field { flex:1;min-width:min(182px,100%); }
.cleanSlate-plugin-detail-shop .cleanSlate-plugin-field input { min-height:32px;padding:5px 8px;border-radius:7px; }
.cleanSlate-plugin-detail-shop-hint { flex-basis:100%;color:var(--plugin-muted); }
.cleanSlate-plugin-detail-feedback { display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;padding:10px 0;border-bottom:1px solid var(--plugin-border); }
.cleanSlate-plugin-detail-connection .cleanSlate-plugin-detail-feedback { padding:6px 0 0;border:0; }
.cleanSlate-plugin-detail-section .cleanSlate-plugin-detail-docs { margin:4px 0 0 -10px; }
.cleanSlate-plugin-detail-feedback:empty,.cleanSlate-plugin-detail-controls:empty,.cleanSlate-plugin-detail-actions:empty { display:none; }
.cleanSlate-plugin-detail-content { display:grid;gap:26px;padding:22px 0 0; }
.cleanSlate-plugin-detail-content:empty { padding:0; }
.cleanSlate-plugin-detail-section { min-width:0; }
.cleanSlate-plugin-detail-section:empty { display:none; }
.cleanSlate-plugin-detail-section h2 { margin:0 0 10px;font-size:15px;font-weight:550;line-height:20px; }
.cleanSlate-plugin-detail-section .cleanSlate-plugin-detail-capabilities-heading { margin-bottom:8px;font-size:13px;font-weight:500; }
.cleanSlate-plugin-detail-section h2 + p { margin-bottom:10px; }
.cleanSlate-plugin-detail-section p:last-child { margin-bottom:0; }
.cleanSlate-plugin-detail-capabilities {
	display:flex;flex-wrap:wrap;gap:6px;width:fit-content;max-width:100%;margin:0;padding:0;list-style:none;
}
.cleanSlate-plugin-detail-capabilities li {
	max-width:100%;padding:3px 8px;border-radius:5px;background:color-mix(in srgb,var(--vscode-foreground) 5%,transparent);
	font-size:13px;line-height:18px;overflow-wrap:anywhere;
}
.cleanSlate-plugin-detail-tools { margin:0;padding:0;list-style:none; }
.cleanSlate-plugin-detail-tools .cleanSlate-plugin-detail-row { padding:11px 0;gap:16px; }
.cleanSlate-plugin-detail-tools .cleanSlate-plugin-detail-row:last-child { border-bottom:1px solid var(--plugin-border); }
.cleanSlate-plugin-detail-row { display:flex;align-items:center;gap:10px;min-height:42px;width:100%;padding:8px 0;border:0;border-top:1px solid var(--plugin-border);background:transparent;text-align:left;font-size:13px; }
.cleanSlate-plugin-detail-row-copy { display:flex;flex-direction:column;gap:4px;flex:1;min-width:0;overflow-wrap:anywhere; }
button.cleanSlate-plugin-detail-row:hover { background:var(--vscode-list-hoverBackground); }
.cleanSlate-plugin-detail-row > .codicon,.cleanSlate-plugin-detail-row small { color:var(--plugin-muted); }
.cleanSlate-plugin-detail small { font-size:12px;line-height:16px; }
.cleanSlate-plugin-detail-section dl { margin:0; }
.cleanSlate-plugin-detail-section dl .cleanSlate-plugin-detail-row { display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);overflow-wrap:anywhere; }
.cleanSlate-plugin-detail-section dd { margin:0;color:var(--plugin-muted); }
.cleanSlate-plugin-detail [role="alert"],.cleanSlate-plugin-detail .cleanSlate-plugin-detail-error { color:var(--vscode-errorForeground);font-size:12px;line-height:1.55;overflow-wrap:anywhere; }
.cleanSlate-plugin-detail [role="alert"] { margin-top:12px; }
.cleanSlate-plugin-detail [role="alert"]:empty,.cleanSlate-plugin-detail[aria-busy="true"] .cleanSlate-plugin-detail-content,.cleanSlate-plugin-detail[aria-busy="true"] .cleanSlate-plugin-detail-controls,.cleanSlate-plugin-detail[aria-busy="true"] .cleanSlate-plugin-detail-feedback { display:none; }
.cleanSlate-plugin-detail-header-loading { display:flex;align-items:center;gap:14px;flex:none;max-width:100%; }
.cleanSlate-plugin-detail-skeleton-status { width:64px;height:10px; }
.cleanSlate-plugin-detail-skeleton-button { width:94px;height:32px;border-radius:7px; }
.cleanSlate-plugin-detail-loading { padding-top:22px; }
.cleanSlate-plugin-detail-loading .cleanSlate-plugin-skeleton-copy { gap:8px; }
.cleanSlate-plugin-detail-loading .cleanSlate-plugin-detail-row { min-height:56px; }
.cleanSlate-plugin-detail-skeleton-heading { width:102px;height:12px;margin-bottom:14px; }
.cleanSlate-customize { position:relative; }
@media (max-width:1000px) { .cleanSlate-customize-main { padding:32px 36px 60px; }.cleanSlate-plugin-search { width:220px; }.cleanSlate-plugins-grid { column-gap:30px; } }
@media (max-width:700px) { .cleanSlate-customize-main { padding:28px 24px 50px; }.cleanSlate-plugins-grid { grid-template-columns:1fr; }.cleanSlate-plugins-toolbar { width:100%; }.cleanSlate-plugin-search { flex:1;width:auto; } }
@container (max-width:650px) {
	.cleanSlate-plugins-grid { grid-template-columns:1fr; }
	.cleanSlate-plugins-toolbar { width:100%; }
	.cleanSlate-plugin-search { flex:1;width:auto; }
	.cleanSlate-plugin-detail-header { align-items:stretch;flex-direction:column;padding-bottom:18px; }
	.cleanSlate-plugin-detail-identity { flex:none; }
	.cleanSlate-plugin-detail-controls { justify-content:flex-start;max-width:100%; }
	.cleanSlate-plugin-detail-actions { justify-content:flex-start; }
}
`;
