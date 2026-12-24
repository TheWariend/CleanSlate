/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { registerThemingParticipant } from '../../../../../platform/theme/common/themeService.js';
import { editorBackground, quickInputBackground } from '../../../../../platform/theme/common/colorRegistry.js';
import { CLEANSLATE_THEME_STYLES } from '../cleanSlateTheme.js';

registerThemingParticipant((_theme, collector) => {
	const editorColor = _theme.getColor(editorBackground);
	const pickerColor = _theme.getColor(quickInputBackground);
	const pickerBackground = pickerColor && editorColor ? pickerColor.makeOpaque(editorColor).toString() : 'var(--vscode-editor-background)';
	collector.addRule(`

		.monaco-workbench {
			--cleanSlate-workspace-canvas-radius: 12px;
			--cleanSlate-sidebar-background: var(--vscode-sideBar-background);
		}

		.monaco-workbench:not(.cleanSlate-agent-manager-host-active) { background-color: var(--vscode-sideBar-background); }
		.monaco-workbench .part.editor { border-radius: var(--cleanSlate-workspace-canvas-radius); overflow: hidden; }

		.cleanSlate-agent-manager-host-active {
			--cleanSlate-agent-manager-titlebar-control-offset: 12px;
			position: relative;
			width: 100%;
			height: 100%;
			overflow: hidden;
		}

		/* Keep modal dialogs visible while the editor parts are hidden. Project
		   selection waits for these trust/import dialogs to be answered. */
		.cleanSlate-agent-manager-host-active > :not(.cleanSlate-agent-manager-surface):not(.part.titlebar):not(.quick-input-widget):not(.context-view):not(.monaco-dialog-modal-block) {
			display: none !important;
		}

		/* Pickers cover the transcript, so their surface must remain opaque even
		   when the surrounding macOS workbench uses native transparent material. */
		.monaco-workbench .quick-input-widget {
			background-color: ${pickerBackground} !important;
			border: 1px solid var(--cleanSlate-border);
			border-radius: 12px;
			box-shadow: 0 16px 48px var(--vscode-widget-shadow);
			overflow: hidden;
		}

		.monaco-workbench .quick-input-title { padding: 8px 12px; }
		.monaco-workbench .quick-input-header { padding: 10px 12px 8px; gap: 6px; }
		.monaco-workbench .quick-input-header .quick-input-action .monaco-button {
			box-sizing: border-box;
			min-width: 72px;
			min-height: 28px;
			padding: 4px 16px;
			border-radius: 4px;
			line-height: 18px;
		}
		.monaco-workbench .quick-input-list .quick-input-list-label-meta { font-size: 12px; }

		.cleanSlate-agent-manager-host-active > .part.titlebar {
			display: flex !important;
			position: relative;
			background: var(--vscode-sideBar-background);
			border-bottom: none;
			-webkit-app-region: drag;
		}

		.cleanSlate-agent-manager-host-active > .part.titlebar > .titlebar-container {
			visibility: hidden;
			pointer-events: none;
		}

		.cleanSlate-agent-manager-host-active > .part.titlebar > .titlebar-container > .titlebar-drag-region {
			visibility: visible;
		}

		.cleanSlate-agent-manager-surface {
			--cleanSlate-workspace-canvas-inset: 6px;
			--cleanSlate-agent-manager-nav-width: 320px;
			--cleanSlate-agent-manager-right-width: 440px;
			--cleanSlate-agent-manager-ease: cubic-bezier(0.2, 0, 0, 1);
			--cleanSlate-agent-manager-surface-bg: var(--vscode-editor-background);
				--cleanSlate-agent-manager-nav-bg: var(--cleanSlate-sidebar-background, var(--vscode-sideBar-background));
				--cleanSlate-agent-manager-panel-bg: var(--vscode-editor-background);
				--cleanSlate-agent-manager-card-bg: var(--vscode-input-background);
				--cleanSlate-agent-manager-card-hover-bg: var(--vscode-list-hoverBackground);
				--cleanSlate-agent-manager-active-bg: var(--vscode-list-inactiveSelectionBackground, var(--vscode-list-activeSelectionBackground));
				--cleanSlate-agent-manager-project-active-bg: var(--vscode-list-hoverBackground);
				--cleanSlate-agent-manager-row-border: var(--vscode-contrastBorder, var(--vscode-panel-border));
				--cleanSlate-agent-manager-subtle-bg: var(--vscode-toolbar-hoverBackground);
				--cleanSlate-agent-manager-hover-bg: var(--vscode-list-hoverBackground);
				--cleanSlate-agent-manager-border: var(--cleanSlate-border);
					--cleanSlate-agent-manager-border-strong: var(--vscode-focusBorder);
					--cleanSlate-agent-manager-text: var(--vscode-foreground);
					/* Actually softer than full foreground — chat titles sit one tier
					   below project names. Was previously an alias of
					   foreground, which flattened the sidebar hierarchy. */
					--cleanSlate-agent-manager-text-soft: color-mix(in srgb, var(--vscode-foreground) 72%, var(--vscode-descriptionForeground));
					--cleanSlate-agent-manager-text-muted: var(--vscode-descriptionForeground);
				--cleanSlate-agent-manager-row-radius: 7px;
				--cleanSlate-agent-manager-shadow: var(--vscode-widget-shadow);
				position: relative;
				width: 100%;
				height: 100%;
			min-width: 0;
			min-height: 0;
			display: grid;
			grid-template-columns: var(--cleanSlate-agent-manager-nav-width) minmax(0, 1fr) 0;
			grid-template-rows: minmax(0, 1fr);
			box-sizing: border-box;
				background: var(--cleanSlate-agent-manager-nav-bg);
				color: var(--cleanSlate-agent-manager-text);
				font-family: var(--vscode-font-family);
				overflow: hidden;
			}

		/* Reveal the native macOS sidebar material through every covering layer. */
		body:has(.monaco-workbench.mac:not(.web)),
		.monaco-workbench.mac:not(.web) {
			background: transparent !important;
		}

		.monaco-workbench.mac:not(.web) {
			--cleanSlate-sidebar-background: color-mix(in srgb, var(--vscode-sideBar-background) 20%, transparent);
		}

		.monaco-workbench.mac:not(.web).cleanSlate-agent-manager-host-active > .cleanSlate-agent-manager-surface {
			background: transparent;
		}

		.monaco-workbench.mac:not(.web) .part.sidebar,
		.monaco-workbench.mac:not(.web) .part.activitybar,
		.monaco-workbench.mac:not(.web) .part.titlebar {
			/* These parts also apply opaque theme colors as inline styles. */
			background-color: var(--cleanSlate-sidebar-background) !important;
		}

		@media (prefers-reduced-transparency: reduce) {
			.monaco-workbench.mac:not(.web) {
				--cleanSlate-sidebar-background: var(--vscode-sideBar-background);
			}
		}

		.cleanSlate-agent-manager-surface:focus,
		.cleanSlate-agent-manager-surface:focus-visible {
			outline: none !important;
		}

		.cleanSlate-agent-manager-host-active button:focus,
		.cleanSlate-agent-manager-host-active button:focus-visible,
		.cleanSlate-agent-manager-host-active [role="button"]:focus,
		.cleanSlate-agent-manager-host-active [role="button"]:focus-visible,
		.cleanSlate-agent-manager-surface button:focus,
		.cleanSlate-agent-manager-surface button:focus-visible,
		.cleanSlate-agent-manager-surface [role="button"]:focus,
		.cleanSlate-agent-manager-surface [role="button"]:focus-visible {
			box-shadow: none !important;
		}

		.cleanSlate-agent-manager-host-active button:focus-visible,
		.cleanSlate-agent-manager-host-active [role="button"]:focus-visible,
		.cleanSlate-agent-manager-surface button:focus-visible,
		.cleanSlate-agent-manager-surface [role="button"]:focus-visible {
			outline: 2px solid var(--vscode-focusBorder) !important;
			outline-offset: -2px;
		}

		.cleanSlate-agent-manager-surface.integrated-titlebar {
			--cleanSlate-agent-workspace-titlebar-height: 40px;
			--cleanSlate-agent-manager-titlebar-content-left: calc(var(--cleanSlate-agent-manager-nav-width) + 18px);
			--cleanSlate-agent-manager-compact-titlebar-left: 128px;
			grid-template-rows: var(--cleanSlate-agent-workspace-titlebar-height) minmax(0, 1fr);
			transition: grid-template-rows 220ms var(--cleanSlate-agent-manager-ease);
		}

		.cleanSlate-agent-manager-surface.integrated-titlebar:has(> .cleanSlate-agent-manager-integrated-titlebar-nav > .cleanSlate-agent-manager-history-nav) {
			--cleanSlate-agent-manager-compact-titlebar-left: 188px;
		}

		.cleanSlate-agent-manager-surface.integrated-titlebar.nav-collapsed {
			--cleanSlate-agent-manager-titlebar-content-left: var(--cleanSlate-agent-manager-compact-titlebar-left);
		}

		.cleanSlate-browser-chrome-reveal {
			display: none;
			position: absolute;
			top: 0;
			left: 0;
			right: 0;
			height: 4px;
			z-index: 10;
			-webkit-app-region: no-drag;
		}

		.integrated-titlebar.browser-mode.nav-collapsed:not(.settings-panel-open) > .cleanSlate-browser-chrome-reveal {
			display: block;
		}

		.cleanSlate-agent-manager-surface.integrated-titlebar.browser-chrome-hidden {
			--cleanSlate-agent-workspace-titlebar-height: 12px;
		}

		.browser-chrome-hidden > .cleanSlate-browser-chrome-reveal {
			height: 14px;
			cursor: default;
		}

		.cleanSlate-browser-chrome-reveal::after {
			content: '';
			position: absolute;
			top: 4px;
			left: calc(50% - 18px);
			width: 36px;
			height: 3px;
			border-radius: 2px;
			background: var(--vscode-descriptionForeground);
			opacity: 0;
			transition: opacity 160ms ease;
		}

		.browser-chrome-hidden > .cleanSlate-browser-chrome-reveal::after {
			opacity: .55;
		}

		.integrated-titlebar > .cleanSlate-agent-manager-integrated-titlebar-nav,
		.integrated-titlebar > .cleanSlate-agent-manager-integrated-titlebar-main {
			transition: opacity 160ms ease, transform 220ms var(--cleanSlate-agent-manager-ease), visibility 0s;
		}

		.integrated-titlebar > .cleanSlate-agent-manager-integrated-titlebar-main {
			overflow: hidden;
		}

		.browser-chrome-hidden > .cleanSlate-agent-manager-integrated-titlebar-nav,
		.browser-chrome-hidden > .cleanSlate-agent-manager-integrated-titlebar-main {
			visibility: hidden;
			opacity: 0;
			transform: translateY(-8px);
			pointer-events: none;
			transition: opacity 160ms ease, transform 220ms var(--cleanSlate-agent-manager-ease), visibility 0s 220ms;
		}

		.cleanSlate-agent-manager-surface.right-pane-visible {
			grid-template-columns: var(--cleanSlate-agent-manager-nav-width) minmax(560px, 1fr) var(--cleanSlate-agent-manager-right-width);
		}

		.cleanSlate-agent-manager-surface.nav-collapsed {
			grid-template-columns: 0 minmax(0, 1fr) 0;
		}

		.cleanSlate-agent-manager-surface.nav-collapsed.right-pane-visible {
			grid-template-columns: 0 minmax(560px, 1fr) var(--cleanSlate-agent-manager-right-width);
		}

		.cleanSlate-agent-manager-surface.hidden {
			display: none;
		}

		.cleanSlate-agent-manager-integrated-titlebar-nav {
			grid-column: 1;
			grid-row: 1;
			position: relative;
			z-index: 2;
			min-width: 0;
			min-height: 0;
			box-sizing: border-box;
			border-right: 0;
			border-bottom: none;
			background: transparent;
			-webkit-app-region: drag;
		}

		.cleanSlate-agent-manager-integrated-titlebar-main {
			grid-column: 1 / -1;
			grid-row: 1;
			z-index: 1;
			min-width: 0;
			min-height: 0;
			display: flex;
			align-items: center;
			box-sizing: border-box;
			border-bottom: none;
			background: var(--cleanSlate-agent-manager-nav-bg);
			-webkit-app-region: drag;
		}

		.cleanSlate-agent-manager-integrated-titlebar-nav > .cleanSlate-agent-manager-nav-toggle-inline {
			position: absolute;
			top: 3px;
			left: 83px;
			width: 28px;
			height: 28px;
			display: inline-flex;
			align-items: center;
			justify-content: center;
			border: 0;
			border-radius: 6px;
			background: transparent;
			color: var(--cleanSlate-agent-manager-text-muted);
			cursor: pointer;
			padding: 0;
			font-size: 16px;
			line-height: 1;
			pointer-events: auto;
			visibility: visible;
			transition: background-color 120ms ease, color 120ms ease;
			-webkit-app-region: no-drag;
		}

		.cleanSlate-agent-manager-integrated-titlebar-nav > .cleanSlate-agent-manager-nav-toggle-inline:hover {
			background: var(--vscode-toolbar-hoverBackground);
			color: var(--vscode-foreground);
		}

		.cleanSlate-agent-manager-history-nav {
			display: flex;
			flex: none;
			align-items: center;
			gap: 4px;
		}

		.cleanSlate-agent-manager-integrated-titlebar-nav > .cleanSlate-agent-manager-history-nav {
			position: absolute;
			top: 3px;
			right: 10px;
		}

		.nav-collapsed > .cleanSlate-agent-manager-integrated-titlebar-nav > .cleanSlate-agent-manager-history-nav {
			right: auto;
			left: 116px;
		}

		.cleanSlate-agent-manager-history-button {
			display: grid;
			place-items: center;
			width: 28px;
			height: 28px;
			padding: 0;
			border: 0;
			border-radius: 6px;
			background: transparent;
			color: var(--vscode-descriptionForeground);
			cursor: pointer;
			-webkit-app-region: no-drag;
		}

		.cleanSlate-agent-manager-history-button:hover:not(:disabled) {
			background: var(--vscode-toolbar-hoverBackground);
			color: var(--vscode-foreground);
		}

		.cleanSlate-agent-manager-history-button:disabled {
			opacity: .45;
			cursor: default;
		}

		.cleanSlate-agent-manager-surface .cleanSlate-agent-manager-history-button:focus-visible,
		.cleanSlate-agent-manager-host-active .cleanSlate-agent-manager-history-button:focus-visible {
			outline: 1px solid var(--vscode-focusBorder) !important;
			outline-offset: -2px;
		}

		.cleanSlate-agent-manager-surface ::-webkit-scrollbar {
			width: 8px;
			height: 8px;
		}

		.cleanSlate-agent-manager-surface ::-webkit-scrollbar-track {
			background: transparent !important;
		}

		.cleanSlate-agent-manager-surface ::-webkit-scrollbar-thumb {
			min-height: 28px;
			border: 2px solid transparent;
			border-radius: 999px;
			background: var(--vscode-scrollbarSlider-background);
			background-clip: padding-box;
		}

		.cleanSlate-agent-manager-surface ::-webkit-scrollbar-thumb:hover {
			background: var(--vscode-scrollbarSlider-hoverBackground);
			background-clip: padding-box;
		}

		.cleanSlate-agent-manager-nav {
			grid-column: 1;
			grid-row: 1;
			min-width: 0;
			min-height: 0;
					display: flex;
					flex-direction: column;
					gap: 2px;
					padding: 14px 10px 10px;
			box-sizing: border-box;
			border-right: 0;
				background: var(--cleanSlate-agent-manager-nav-bg);
				overflow: hidden;
				position: relative;
				will-change: opacity, transform;
		}

		.cleanSlate-agent-manager-surface.integrated-titlebar .cleanSlate-agent-manager-nav {
			grid-row: 2;
			padding-top: 10px;
		}

		.cleanSlate-agent-manager-surface.nav-collapsed .cleanSlate-agent-manager-nav {
			visibility: hidden;
			opacity: 0;
			transform: translateX(-10px);
			pointer-events: none;
			border-right-color: transparent;
		}

		.cleanSlate-agent-manager-surface.nav-collapsed .cleanSlate-agent-manager-resize-handle {
			display: none;
		}

		.cleanSlate-agent-manager-resize-handle {
			position: absolute;
			top: 0;
			bottom: 0;
			left: var(--cleanSlate-agent-manager-nav-width);
			z-index: 4;
			width: 8px;
			transform: translateX(-4px);
			cursor: col-resize;
			outline: 0;
		}

		.cleanSlate-agent-manager-resize-handle::before {
			content: '';
			position: absolute;
			top: 0;
			bottom: 0;
			left: 3px;
			width: 1px;
			background: transparent;
		}

		.cleanSlate-agent-manager-resize-handle:hover::before,
		.cleanSlate-agent-manager-resize-handle:focus-visible::before,
		.cleanSlate-agent-manager-surface.resizing-nav .cleanSlate-agent-manager-resize-handle::before {
			background: transparent;
		}

		.cleanSlate-agent-manager-surface.resizing-nav {
			user-select: none;
			transition: none !important;
		}

		.cleanSlate-agent-manager-surface.resizing-nav iframe,
		.cleanSlate-agent-manager-surface.resizing-nav webview {
			pointer-events: none !important;
		}

			.cleanSlate-agent-manager-main {
				grid-column: 2;
				grid-row: 1;
				min-width: 0;
				min-height: 0;
				display: flex;
				flex-direction: column;
				align-items: stretch;
				position: relative;
				overflow: hidden;
				margin: 0 var(--cleanSlate-workspace-canvas-inset) var(--cleanSlate-workspace-canvas-inset) 0;
				border-radius: var(--cleanSlate-workspace-canvas-radius);
				background: var(--cleanSlate-agent-manager-surface-bg);
			}

		.cleanSlate-agent-manager-surface.integrated-titlebar .cleanSlate-agent-manager-main {
			grid-row: 2;
		}

		.cleanSlate-agent-manager-surface.right-pane-visible .cleanSlate-agent-manager-main {
			border-right: 1px solid var(--cleanSlate-agent-manager-border);
		}

		.cleanSlate-agent-manager-right-resize-handle {
			display: none;
			position: absolute;
			top: 0;
			bottom: 0;
			right: var(--cleanSlate-agent-manager-right-width);
			z-index: 5;
			width: 8px;
			transform: translateX(4px);
			cursor: col-resize;
			outline: 0;
		}

		.cleanSlate-agent-manager-surface.integrated-titlebar .cleanSlate-agent-manager-right-resize-handle {
			top: var(--cleanSlate-agent-workspace-titlebar-height);
		}

		.cleanSlate-agent-manager-surface.right-pane-visible .cleanSlate-agent-manager-right-resize-handle {
			display: block;
		}

		.cleanSlate-agent-manager-right-resize-handle::before {
			content: '';
			position: absolute;
			top: 0;
			bottom: 0;
			right: 3px;
			width: 1px;
			background: transparent;
		}

		.cleanSlate-agent-manager-right-resize-handle:hover::before,
		.cleanSlate-agent-manager-right-resize-handle:focus-visible::before,
		.cleanSlate-agent-manager-surface.resizing-right .cleanSlate-agent-manager-right-resize-handle::before {
			background: transparent;
		}

		.cleanSlate-agent-manager-surface.resizing-right {
			user-select: none;
			transition: none !important;
		}

		.cleanSlate-agent-manager-surface.resizing-right iframe,
		.cleanSlate-agent-manager-surface.resizing-right webview {
			pointer-events: none !important;
		}

		.cleanSlate-agent-manager-right-pane {
			grid-column: 3;
			grid-row: 1;
			display: flex;
			min-width: 0;
			min-height: 0;
			flex-direction: column;
			background: var(--cleanSlate-agent-manager-panel-bg);
			color: var(--cleanSlate-agent-manager-text);
			overflow: hidden;
			visibility: hidden;
			opacity: 0;
			pointer-events: none;
			will-change: opacity;
		}

		.cleanSlate-agent-manager-surface.integrated-titlebar .cleanSlate-agent-manager-right-pane {
			grid-row: 2;
		}

		.cleanSlate-agent-manager-surface.right-pane-visible .cleanSlate-agent-manager-right-pane {
			visibility: visible;
			opacity: 1;
			will-change: auto;
			pointer-events: auto;
		}

		.cleanSlate-agent-manager-right-header {
			flex: 0 0 auto;
			min-height: 52px;
			display: flex;
			align-items: center;
			justify-content: space-between;
			gap: 8px;
			padding: 8px 10px;
			box-sizing: border-box;
			border-bottom: 1px solid var(--cleanSlate-agent-manager-border);
			background: var(--cleanSlate-agent-manager-panel-bg);
		}

		.cleanSlate-agent-manager-right-pane.launcher > .cleanSlate-agent-manager-right-header {
			display: none;
		}

		.cleanSlate-agent-manager-right-header-main {
			min-width: 0;
			flex: 1 1 auto;
			display: flex;
			flex-direction: row;
			align-items: center;
			justify-content: flex-start;
			gap: 8px;
		}

		.cleanSlate-agent-manager-right-title {
			display: none;
		}

		.cleanSlate-agent-manager-right-tabs {
			min-width: 0;
			display: flex;
			align-items: center;
			gap: 4px;
			overflow-x: auto;
			scrollbar-width: none;
			order: 1;
		}

		.cleanSlate-agent-manager-right-tabs::-webkit-scrollbar {
			display: none;
		}

		.cleanSlate-agent-manager-right-tab {
			flex: 0 0 auto;
			height: 32px;
			display: inline-flex;
			align-items: center;
			gap: 6px;
			padding: 0 10px;
			box-sizing: border-box;
			border: 1px solid transparent;
			border-radius: 9px;
			background: transparent;
			color: var(--cleanSlate-agent-manager-text-muted);
			font-family: var(--vscode-font-family);
			font-size: 12px;
			font-weight: 600;
			cursor: pointer;
			transition: background-color 140ms var(--cleanSlate-agent-manager-ease), color 140ms var(--cleanSlate-agent-manager-ease), border-color 140ms var(--cleanSlate-agent-manager-ease);
		}

		.cleanSlate-agent-manager-right-tab:hover {
			background: var(--cleanSlate-agent-manager-card-bg);
			color: var(--cleanSlate-agent-manager-text);
		}

		.cleanSlate-agent-manager-right-tab:focus {
			outline: none !important;
			box-shadow: none !important;
			border-color: transparent !important;
		}

		.cleanSlate-agent-manager-right-tab:focus-visible {
			outline: none !important;
			box-shadow: none !important;
			border-color: transparent !important;
		}

		.cleanSlate-agent-manager-right-tab.active {
			background: var(--cleanSlate-agent-manager-card-bg);
			border-color: transparent !important;
			color: var(--cleanSlate-agent-manager-text);
		}

		.cleanSlate-agent-manager-right-tab-label {
			max-width: 140px;
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}

		.cleanSlate-agent-manager-right-tab-close {
			width: 16px;
			height: 16px;
			display: inline-flex;
			align-items: center;
			justify-content: center;
			margin: 0 -2px 0 2px;
			border-radius: 4px;
			color: var(--cleanSlate-agent-manager-text-muted);
			opacity: 0;
			transition: opacity 120ms ease, background-color 120ms ease, color 120ms ease;
		}

		.cleanSlate-agent-manager-right-tab-close .codicon {
			font-size: 12px;
		}

		.cleanSlate-agent-manager-right-tab:hover .cleanSlate-agent-manager-right-tab-close,
		.cleanSlate-agent-manager-right-tab.active .cleanSlate-agent-manager-right-tab-close {
			opacity: 1;
		}

		.cleanSlate-agent-manager-right-tab-close:hover {
			background: var(--cleanSlate-agent-manager-card-hover-bg);
			color: var(--cleanSlate-agent-manager-text);
		}

		.cleanSlate-agent-manager-right-tab-add {
			width: 28px;
			height: 28px;
			flex: 0 0 auto;
			display: inline-flex;
			align-items: center;
			justify-content: center;
			border: 0;
			border-radius: 7px;
			background: transparent;
			color: var(--cleanSlate-agent-manager-text-muted);
			cursor: pointer;
			padding: 0;
			transition: background-color 120ms ease, color 120ms ease;
		}

		.cleanSlate-agent-manager-right-tab-add:hover {
			background: var(--cleanSlate-agent-manager-card-bg);
			color: var(--cleanSlate-agent-manager-text);
		}

		/* Empty-pane launcher: centered stack of surface rows. */
		.cleanSlate-agent-manager-right-body.launcher {
			display: flex;
			align-items: center;
			justify-content: center;
			padding: 24px 28px;
		}

		.cleanSlate-agent-manager-launcher {
			width: 100%;
			max-width: 560px;
			display: flex;
			flex-direction: column;
			gap: 10px;
		}

		.cleanSlate-agent-manager-launcher-row {
			display: flex;
			align-items: center;
			gap: 12px;
			width: 100%;
			min-height: 48px;
			padding: 0 16px;
			border: 0;
			border-radius: 10px;
			background: var(--cleanSlate-agent-manager-card-bg);
			color: var(--cleanSlate-agent-manager-text-soft);
			font-family: var(--vscode-font-family);
			font-size: 14px;
			text-align: left;
			cursor: pointer;
			box-sizing: border-box;
			transition: background-color 120ms ease, color 120ms ease;
		}

		.cleanSlate-agent-manager-launcher-row:hover {
			background: var(--cleanSlate-agent-manager-card-hover-bg);
			color: var(--cleanSlate-agent-manager-text);
		}

		.cleanSlate-agent-manager-launcher-icon {
			width: 20px;
			height: 20px;
			display: inline-flex;
			align-items: center;
			justify-content: center;
			flex: 0 0 auto;
			color: var(--cleanSlate-agent-manager-text-muted);
			font-size: 16px;
		}

		.cleanSlate-agent-manager-launcher-row:hover .cleanSlate-agent-manager-launcher-icon {
			color: var(--cleanSlate-agent-manager-text);
		}

		.cleanSlate-environment-host {
			position: absolute;
			right: 14px;
			top: 14px;
			bottom: 14px;
			width: 286px;
			z-index: 8;
			overflow-y: auto;
			scrollbar-width: thin;
			pointer-events: none;
		}
		.cleanSlate-environment-host {
			scrollbar-color: var(--vscode-scrollbarSlider-background, rgba(121, 121, 121, 0.4)) transparent;
		}
		.cleanSlate-environment-host::-webkit-scrollbar { width: 6px; height: 6px; }
		.cleanSlate-environment-host::-webkit-scrollbar-track,
		.cleanSlate-environment-host::-webkit-scrollbar-corner { background: transparent; }
		.cleanSlate-environment-host::-webkit-scrollbar-thumb {
			background: var(--vscode-scrollbarSlider-background, rgba(121, 121, 121, 0.4));
			border-radius: 6px;
		}
		.cleanSlate-environment-host::-webkit-scrollbar-thumb:hover { background: var(--vscode-scrollbarSlider-hoverBackground, rgba(121, 121, 121, 0.6)); }
		.cleanSlate-environment-host[hidden] { display: none; }
		.cleanSlate-environment-host:not([hidden]) .cleanSlate-environment { animation: cleanSlateEnvironmentEnter 160ms ease-out; }
		@keyframes cleanSlateEnvironmentEnter { from { opacity: 0; transform: translateX(8px); } to { opacity: 1; transform: translateX(0); } }
		@media (prefers-reduced-motion: reduce) { .cleanSlate-environment-host:not([hidden]) .cleanSlate-environment { animation: none; } }
		.cleanSlate-agent-manager-main.environment-visible { padding-right: 314px; box-sizing: border-box; }
		.cleanSlate-agent-manager-surface.right-pane-visible .cleanSlate-agent-manager-main.environment-visible { padding-right: 0; }
		.cleanSlate-environment {
			pointer-events: auto;
			padding: 13px 10px;
			border: 1px solid var(--cleanSlate-agent-manager-border);
			border-radius: 16px;
			background: var(--vscode-sideBar-background);
			color: var(--cleanSlate-agent-manager-text);
			box-shadow: 0 5px 20px var(--vscode-widget-shadow);
			font-size: 13px;
		}
		.cleanSlate-environment-header { padding: 0 7px 6px; color: var(--cleanSlate-agent-manager-text-muted); font-size: 12px; }
		.cleanSlate-environment-row { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 34px; padding: 7px; border: 0; border-radius: 6px; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
		.cleanSlate-environment-row:hover { background: var(--vscode-list-hoverBackground); }
		.cleanSlate-environment-row:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
		.cleanSlate-environment-row:disabled { opacity: 0.5; cursor: default; }
		.cleanSlate-environment-row > .codicon { flex: 0 0 17px; font-size: 16px; }
		.cleanSlate-environment-agent-logo { width: 17px; height: 17px; flex: 0 0 17px; display: inline-flex; align-items: center; justify-content: center; }
		.cleanSlate-environment-agent-logo img { width: 17px; height: 17px; object-fit: contain; }
		.cleanSlate-environment-agent-logo.monochrome { background: currentColor; mask-size: contain; mask-position: center; mask-repeat: no-repeat; -webkit-mask-size: contain; -webkit-mask-position: center; -webkit-mask-repeat: no-repeat; }
		.cleanSlate-environment-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
		.cleanSlate-environment-meta { display: flex; gap: 5px; flex: 0 0 auto; color: var(--cleanSlate-agent-manager-text-muted); font-size: 11px; }
		.cleanSlate-environment-added { color: var(--vscode-gitDecoration-addedResourceForeground); }
		.cleanSlate-environment-deleted { color: var(--vscode-gitDecoration-deletedResourceForeground); }
		.cleanSlate-environment-section { margin-top: 9px; padding-top: 10px; border-top: 1px solid var(--cleanSlate-agent-manager-border); }
		.cleanSlate-environment-caption { color: var(--cleanSlate-agent-manager-text-muted); font-size: 11px; padding: 0 7px 6px; }
		.cleanSlate-environment-expanded { margin: 3px 5px 8px; padding: 6px; border-radius: 7px; background: var(--vscode-editor-background); }
		.cleanSlate-environment-expanded[hidden] { display: none; }
		.cleanSlate-environment-worktree-actions { display: flex; flex-wrap: wrap; margin-bottom: 6px; }
		.cleanSlate-environment-worktree-actions > .cleanSlate-environment-row { width: auto; min-height: 28px; gap: 5px; padding: 4px 6px; font-size: 12px; }
		.cleanSlate-environment-worktree-actions > .cleanSlate-environment-detail { flex-basis: 100%; }
		.cleanSlate-environment-detail { padding: 5px 7px; color: var(--cleanSlate-agent-manager-text-muted); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; white-space: pre-wrap; }
		.cleanSlate-environment-input { width: 100%; box-sizing: border-box; padding: 7px; border: 1px solid var(--vscode-input-border, var(--cleanSlate-agent-manager-border)); border-radius: 5px; background: var(--vscode-input-background); color: var(--vscode-input-foreground); }
		.cleanSlate-environment summary { cursor: pointer; padding: 5px 7px; color: var(--cleanSlate-agent-manager-text-muted); }
		@media (max-width: 1050px) { .cleanSlate-agent-manager-main.environment-visible { padding-right: 0; } }

		/* File tab: embedded editor + workspace tree */
		.cleanSlate-agent-manager-right-body.file {
			display: block;
			overflow: hidden;
			padding: 0;
		}

		.cleanSlate-agent-manager-file {
			display: flex;
			width: 100%;
			height: 100%;
			min-height: 0;
		}

		.cleanSlate-agent-manager-file-editor {
			position: relative;
			flex: 1 1 auto;
			min-width: 0;
			height: 100%;
			overflow: hidden;
			background: var(--vscode-editor-background);
		}

		.cleanSlate-agent-manager-file-placeholder {
			position: absolute;
			inset: 0;
			display: flex;
			align-items: center;
			justify-content: center;
			color: var(--cleanSlate-agent-manager-text-muted);
			font-family: var(--vscode-font-family);
			font-size: 13px;
			pointer-events: none;
		}

		.cleanSlate-agent-manager-file-placeholder.hidden {
			display: none;
		}

		.cleanSlate-agent-manager-file-resizer {
			flex: 0 0 auto;
			width: 6px;
			height: 100%;
			margin: 0 -3px;
			z-index: 2;
			cursor: col-resize;
			background: transparent;
			position: relative;
		}

		.cleanSlate-agent-manager-file-resizer::after {
			content: "";
			position: absolute;
			top: 0;
			bottom: 0;
			left: 50%;
			width: 1px;
			transform: translateX(-50%);
			background: color-mix(in srgb, var(--vscode-foreground) 8%, transparent);
			transition: background 120ms ease;
		}

		.cleanSlate-agent-manager-file-resizer:hover::after,
		.cleanSlate-agent-manager-file-resizer.resizing::after {
			background: var(--vscode-focusBorder, color-mix(in srgb, var(--vscode-foreground) 30%, transparent));
			width: 2px;
		}

		.cleanSlate-agent-manager-file-tree {
			flex: 0 0 auto;
			min-width: 160px;
			height: 100%;
			overflow: auto;
			padding: 8px 6px;
			box-sizing: border-box;
		}

		.cleanSlate-agent-manager-file-row {
			display: flex;
			align-items: center;
			gap: 6px;
			width: 100%;
			height: 24px;
			padding: 0 8px;
			border: 0;
			border-radius: 5px;
			background: transparent;
			color: var(--cleanSlate-agent-manager-text);
			font-family: var(--vscode-font-family);
			font-size: 13px;
			text-align: left;
			cursor: pointer;
			box-sizing: border-box;
		}

		.cleanSlate-agent-manager-file-row:hover {
			background: var(--vscode-list-hoverBackground, color-mix(in srgb, var(--vscode-foreground) 8%, transparent));
		}

		.cleanSlate-agent-manager-file-row.active {
			background: var(--vscode-list-activeSelectionBackground, color-mix(in srgb, var(--vscode-foreground) 14%, transparent));
			color: var(--vscode-list-activeSelectionForeground, var(--cleanSlate-agent-manager-text));
		}

		.cleanSlate-agent-manager-file-icon {
			flex: 0 0 auto;
			font-size: 14px;
			color: var(--cleanSlate-agent-manager-text-muted);
			transition: transform 120ms ease;
		}

		.cleanSlate-agent-manager-file-icon.expanded {
			transform: rotate(90deg);
		}

		.cleanSlate-agent-manager-file-name {
			min-width: 0;
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}

		.cleanSlate-agent-manager-file-empty {
			padding: 16px;
			color: var(--cleanSlate-agent-manager-text-muted);
			font-size: 13px;
		}

		.cleanSlate-agent-manager-right-body {
			flex: 1 1 auto;
			min-width: 0;
			min-height: 0;
			overflow: auto;
			overscroll-behavior: contain;
			scrollbar-gutter: stable;
			padding: 24px 28px 36px;
			box-sizing: border-box;
			line-height: 1.6;
			background: var(--cleanSlate-agent-manager-panel-bg);
			scrollbar-width: thin;
			scrollbar-color: var(--vscode-scrollbarSlider-background) transparent;
		}

		.cleanSlate-agent-manager-right-body.browser {
			padding: 0;
			overflow: hidden;
			scrollbar-gutter: auto;
		}

		.cleanSlate-agent-manager-right-body.review {
			padding: 0;
			overflow: hidden;
			scrollbar-gutter: auto;
			line-height: 1.35;
		}

		.cleanSlate-agent-manager-right-body.terminal {
			padding: 0;
			overflow: hidden;
			scrollbar-gutter: auto;
			background: var(--vscode-terminal-background, var(--cleanSlate-agent-manager-panel-bg));
		}

		.cleanSlate-agent-manager-right-body.side-chat {
			padding: 0;
			overflow: hidden;
		}

		.cleanSlate-agent-manager-side-chat-host {
			width: 100%;
			height: 100%;
			min-width: 0;
			min-height: 0;
			max-width: none;
		}

		/* Task Side chat lives in a resizable pane. Do not inherit the main chat's
		 * 80px outer gutter or its 40px composer padding: at the pane's minimum
		 * width those nested gutters leave the footer narrower than its controls. */
		.cleanSlate-agent-manager-side-chat-host > .cleanSlate-agent-manager-transcript,
		.cleanSlate-agent-manager-side-chat-host > .cleanSlate-agent-manager-bottom {
			width: 100%;
			max-width: none;
		}

		.cleanSlate-agent-manager-side-chat-host .cleanSlate-chat-messages {
			padding: 20px 16px 24px;
		}

		.cleanSlate-agent-manager-side-chat-host .cleanSlate-agent-manager-bottom .cleanSlate-chat-input-container {
			padding: 0 12px 10px;
		}

		.cleanSlate-agent-manager-side-chat-host .cleanSlate-chat-input-container.compact {
			min-height: 0;
		}

		.cleanSlate-agent-manager-side-chat-host .cleanSlate-agent-manager-bottom .cleanSlate-workspace-label {
			display: none;
		}

		.cleanSlate-agent-manager-side-chat-host .cleanSlate-agent-manager-bottom .cleanSlate-input-box {
			border-radius: 14px;
			padding: 5px 10px;
			box-shadow: 0 8px 28px var(--cleanSlate-agent-manager-shadow) !important;
		}

		.cleanSlate-agent-manager-side-chat-host .cleanSlate-agent-manager-bottom .cleanSlate-chat-input {
			min-height: 24px;
			max-height: 72px;
			padding: 1px 0;
			line-height: 1.4;
		}

		.cleanSlate-agent-manager-side-chat-host .cleanSlate-agent-manager-bottom .cleanSlate-input-footer {
			gap: 4px;
			margin-top: 2px;
			padding: 0;
		}

		.cleanSlate-agent-manager-side-chat-host .cleanSlate-agent-manager-bottom .cleanSlate-footer-left {
			gap: 4px;
		}

		.cleanSlate-agent-manager-side-chat-host .cleanSlate-agent-manager-bottom .cleanSlate-dropdown {
			padding: 2px 5px;
		}

		.cleanSlate-agent-manager-right-pane.browser-chat > .cleanSlate-agent-manager-right-header { display: none; }
		.cleanSlate-agent-manager-right-body.editor-chat {
			padding: 0;
			overflow: hidden;
			scrollbar-gutter: auto;
			line-height: normal;
		}
		.cleanSlate-agent-manager-side-chat-host > .cleanSlate-agent-manager-bottom { gap: 0; }
		.cleanSlate-agent-manager-side-chat-host .cleanSlate-input-footer,
		.cleanSlate-agent-manager-side-chat-host .cleanSlate-footer-left { flex-wrap: wrap; min-width: 0; }
		.cleanSlate-agent-manager-side-chat-host .cleanSlate-model-dropdown { min-width: 0; max-width: 140px; }

		.cleanSlate-agent-manager-terminal-container {
			position: relative;
			width: 100%;
			height: 100%;
			min-width: 0;
			min-height: 0;
			padding: 10px 0;
			box-sizing: border-box;
			background: var(--vscode-terminal-background, var(--cleanSlate-agent-manager-panel-bg));
		}

		.cleanSlate-agent-manager-browser-shell {
			width: 100%;
			height: 100%;
			min-width: 0;
			min-height: 0;
			display: flex;
			flex-direction: column;
			background: var(--cleanSlate-agent-manager-panel-bg);
		}

		.cleanSlate-agent-manager-browser-shell > .cleanSlate-agent-manager-right-empty {
			flex: 1 1 auto;
			min-height: 0;
		}

		.cleanSlate-agent-manager-browser-toolbar {
			flex: 0 0 46px;
			min-width: 0;
			display: flex;
			align-items: center;
			gap: 6px;
			padding: 7px 10px;
			box-sizing: border-box;
			border-bottom: 1px solid var(--cleanSlate-agent-manager-border);
			background: var(--cleanSlate-agent-manager-panel-bg);
		}

		.cleanSlate-agent-manager-browser-button {
			width: 30px;
			height: 30px;
			flex: 0 0 auto;
			display: inline-flex;
			align-items: center;
			justify-content: center;
			border: 0;
			border-radius: 8px;
			background: transparent;
			color: var(--cleanSlate-agent-manager-text-muted);
			cursor: pointer;
			padding: 0;
			transition: background-color 120ms ease, color 120ms ease;
		}

		.cleanSlate-agent-manager-browser-button:hover:not(:disabled) {
			background: var(--cleanSlate-agent-manager-card-bg);
			color: var(--cleanSlate-agent-manager-text);
		}

		.cleanSlate-agent-manager-browser-button:disabled {
			opacity: 0.4;
			cursor: default;
		}

		.cleanSlate-agent-manager-browser-annotation-toggle {
			height: 30px;
			flex: 0 0 auto;
			display: inline-flex;
			align-items: center;
			justify-content: center;
			gap: 6px;
			padding: 0 10px;
			box-sizing: border-box;
			border: 1px solid transparent;
			border-radius: 10px;
			background: transparent;
			color: var(--cleanSlate-agent-manager-text-muted);
			font-family: var(--vscode-font-family);
			font-size: 13px;
			line-height: 1;
			white-space: nowrap;
			cursor: pointer;
			transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
		}

		.cleanSlate-agent-manager-browser-annotation-toggle:hover {
			background: var(--cleanSlate-agent-manager-card-bg);
			color: var(--cleanSlate-agent-manager-text);
		}

		.cleanSlate-agent-manager-browser-annotation-toggle:focus-visible {
			outline: 1px solid var(--vscode-focusBorder);
			outline-offset: 2px;
		}

		.cleanSlate-agent-manager-browser-annotation-toggle.active {
			background: var(--vscode-toolbar-activeBackground, var(--cleanSlate-agent-manager-card-bg));
			border-color: var(--vscode-focusBorder);
			color: var(--cleanSlate-agent-manager-text);
		}

		.cleanSlate-agent-manager-browser-address {
			flex: 1 1 auto;
			min-width: 0;
			height: 32px;
			display: flex;
			align-items: center;
			gap: 8px;
			padding: 0 14px;
			box-sizing: border-box;
			border: 1px solid var(--cleanSlate-agent-manager-border);
			border-radius: 999px;
			background: var(--vscode-input-background);
			color: var(--cleanSlate-agent-manager-text-muted);
		}

		.cleanSlate-agent-manager-browser-address input {
			flex: 1 1 auto;
			min-width: 0;
			border: 0;
			outline: 0;
			background: transparent;
			color: var(--cleanSlate-agent-manager-text);
			font-family: var(--vscode-font-family);
			font-size: 13px;
		}

		.cleanSlate-agent-manager-browser-address:focus-within {
			border-color: var(--vscode-focusBorder);
			background: var(--vscode-input-background);
		}

		.cleanSlate-agent-manager-browser-viewport {
			position: relative;
			flex: 1 1 auto;
			min-width: 0;
			min-height: 0;
			overflow: hidden;
			overscroll-behavior: contain;
			background: var(--vscode-editor-background);
		}

		.cleanSlate-agent-manager-right-body::-webkit-scrollbar {
			width: 10px;
			height: 10px;
		}

		.cleanSlate-agent-manager-right-body::-webkit-scrollbar-track {
			background: transparent;
		}

		.cleanSlate-agent-manager-right-body::-webkit-scrollbar-thumb {
			background: var(--vscode-scrollbarSlider-background);
			border-radius: 999px;
			border: 2px solid transparent;
			background-clip: padding-box;
		}

		.cleanSlate-agent-manager-right-body::-webkit-scrollbar-thumb:hover {
			background: var(--vscode-scrollbarSlider-hoverBackground);
			background-clip: padding-box;
		}

		.cleanSlate-agent-manager-right-body::-webkit-scrollbar-thumb:active {
			background: var(--vscode-scrollbarSlider-activeBackground);
			background-clip: padding-box;
		}

		.cleanSlate-agent-manager-artifact-meta {
			display: flex;
			align-items: center;
			gap: 8px;
			margin: 0 0 18px;
		}

		.cleanSlate-agent-manager-artifact-kind {
			padding: 3px 8px;
			border-radius: 999px;
			background: var(--cleanSlate-agent-manager-card-bg);
			color: var(--cleanSlate-agent-manager-text);
			font-size: 11px;
			font-weight: 700;
			text-transform: uppercase;
		}

		.cleanSlate-agent-manager-artifact-copy {
			margin-left: auto;
			display: inline-flex;
			align-items: center;
			gap: 6px;
			padding: 5px 9px;
			border: 1px solid var(--vscode-button-border, transparent);
			border-radius: 5px;
			background: var(--vscode-button-secondaryBackground);
			color: var(--vscode-button-secondaryForeground);
			font: inherit;
			font-size: 12px;
			cursor: pointer;
		}

		.cleanSlate-agent-manager-artifact-copy:hover {
			background: var(--vscode-button-secondaryHoverBackground);
		}

		.cleanSlate-agent-manager-artifact-copy:focus-visible {
			outline: 1px solid var(--vscode-focusBorder);
			outline-offset: 2px;
		}

		.cleanSlate-agent-manager-artifact-content {
			user-select: text;
			-webkit-user-select: text;
		}

		.cleanSlate-agent-manager-right-empty {
			min-height: 100%;
			display: flex;
			flex-direction: column;
			align-items: center;
			justify-content: center;
			gap: 8px;
			padding: 24px;
			box-sizing: border-box;
			text-align: center;
			color: var(--cleanSlate-agent-manager-text-muted);
		}

		.cleanSlate-agent-manager-right-empty-icon {
			width: auto;
			height: auto;
			display: inline-flex;
			align-items: center;
			justify-content: center;
			color: var(--cleanSlate-agent-manager-text-muted);
			font-size: 28px;
			line-height: 1;
			margin-bottom: 8px;
		}

		.cleanSlate-agent-manager-right-empty-icon::before {
			line-height: 1;
		}

		.cleanSlate-agent-manager-right-empty-title {
			color: var(--cleanSlate-agent-manager-text);
			font-size: 13px;
			font-weight: 700;
		}

		.cleanSlate-agent-manager-right-empty-description {
			max-width: 280px;
			font-size: 11px;
			line-height: 1.5;
		}

		.cleanSlate-agent-manager-right-body h1 {
			font-size: 28px;
			line-height: 1.18;
			margin: 0 0 18px;
		}

		.cleanSlate-agent-manager-right-body h2 {
			font-size: 18px;
			line-height: 1.3;
			margin: 28px 0 12px;
		}

		.cleanSlate-agent-manager-right-body h3 {
			font-size: 15px;
			margin: 22px 0 8px;
		}

		.cleanSlate-agent-manager-right-body p,
		.cleanSlate-agent-manager-right-body ul,
		.cleanSlate-agent-manager-right-body ol {
			margin-top: 0;
			margin-bottom: 14px;
		}

		.cleanSlate-agent-manager-right-body code {
			background: var(--vscode-textCodeBlock-background);
			border: 1px solid var(--cleanSlate-agent-manager-border);
			border-radius: 6px;
			padding: 1px 5px;
		}

			.cleanSlate-agent-manager-nav-button,
			.cleanSlate-agent-manager-project,
			.cleanSlate-agent-manager-session {
				width: 100%;
				min-width: 0;
				border: 0;
				border-radius: var(--cleanSlate-agent-manager-row-radius);
				background: transparent;
				color: var(--cleanSlate-agent-manager-text-soft);
				font-family: var(--vscode-font-family);
				text-align: left;
				cursor: pointer;
				box-sizing: border-box;
				outline: 0;
				transition: background-color 120ms ease, color 120ms ease, opacity 120ms ease;
			}

			.cleanSlate-agent-manager-nav-button {
				height: 30px;
				display: flex;
				align-items: center;
				gap: 10px;
				padding: 0 9px;
				font-size: 13px;
				color: var(--cleanSlate-agent-manager-text-soft);
			}

			.cleanSlate-agent-manager-new-chat {
				color: var(--cleanSlate-agent-manager-text);
				margin-bottom: 4px;
			}

				.cleanSlate-agent-manager-nav-button > .codicon {
					width: 18px;
					height: 18px;
					display: inline-flex;
				align-items: center;
				justify-content: center;
				flex: 0 0 auto;
				color: currentColor;
				font-size: 16px;
					opacity: 0.9;
				}

				.cleanSlate-agent-manager-search {
					height: 30px;
				display: flex;
				align-items: center;
				gap: 10px;
				margin: 0 0 8px;
				padding: 0 9px;
				border-radius: var(--cleanSlate-agent-manager-row-radius);
				color: var(--cleanSlate-agent-manager-text-muted);
				background: transparent;
				border: 1px solid transparent;
				box-sizing: border-box;
				transition: border-color 120ms ease, background-color 120ms ease, color 120ms ease;
			}

			.cleanSlate-agent-manager-search:hover {
				background: var(--cleanSlate-agent-manager-card-hover-bg);
				color: var(--cleanSlate-agent-manager-text-soft);
			}

			.cleanSlate-agent-manager-search:focus-within {
				border-color: var(--cleanSlate-agent-manager-row-border);
				background: var(--cleanSlate-agent-manager-card-hover-bg);
				color: var(--cleanSlate-agent-manager-text);
			}

			.cleanSlate-agent-manager-search > .codicon {
				width: 18px;
				height: 18px;
				display: inline-flex;
				align-items: center;
				justify-content: center;
				flex: 0 0 auto;
				font-size: 16px;
			}

		.cleanSlate-agent-manager-search input {
			flex: 1 1 auto;
			min-width: 0;
			border: 0;
			outline: 0;
				background: transparent;
				color: var(--cleanSlate-agent-manager-text);
				font-family: var(--vscode-font-family);
				font-size: 13px;
			}

			.cleanSlate-agent-manager-search input::placeholder {
				color: var(--cleanSlate-agent-manager-text-muted);
				opacity: 0.95;
			}

			.cleanSlate-agent-manager-projects {
				min-width: 0;
				flex: 1 1 auto;
				min-height: 0;
				padding-right: 2px;
				overflow: auto;
			overscroll-behavior: contain;
			scrollbar-gutter: stable;
			scrollbar-width: thin;
			scrollbar-color: var(--vscode-scrollbarSlider-background) transparent;
		}

		.cleanSlate-agent-manager-projects::-webkit-scrollbar {
			width: 10px;
			height: 10px;
		}

		.cleanSlate-agent-manager-projects::-webkit-scrollbar-track {
			background: transparent;
		}

		.cleanSlate-agent-manager-projects::-webkit-scrollbar-thumb {
			min-height: 28px;
			border: 2px solid transparent;
			border-radius: 999px;
			background: var(--vscode-scrollbarSlider-background);
			background-clip: padding-box;
		}

		.cleanSlate-agent-manager-projects::-webkit-scrollbar-thumb:hover {
			background: var(--vscode-scrollbarSlider-hoverBackground);
			background-clip: padding-box;
		}

		.cleanSlate-agent-manager-projects::-webkit-scrollbar-thumb:active {
			background: var(--vscode-scrollbarSlider-activeBackground);
			background-clip: padding-box;
		}

			.cleanSlate-agent-manager-section-label {
				padding: 10px 8px 5px;
				color: var(--cleanSlate-agent-manager-text-muted);
				font-size: 12px;
				font-weight: 600;
				line-height: 1.3;
				letter-spacing: 0;
				opacity: 0.82;
			}

			/* Scheduled page: the Plugins page's frame with one full-width row per task. */
			.cleanSlate-scheduled-page .cleanSlate-plugins-tabs {
				margin-bottom: 14px;
			}

			.cleanSlate-scheduled-page .cleanSlate-plugins-tabs button {
				padding: 7px 14px;
				font-size: 13px;
			}

			.cleanSlate-scheduled-page .cleanSlate-plugins-tabs button[aria-pressed="true"] {
				color: var(--vscode-foreground);
				background: color-mix(in srgb, var(--vscode-foreground) 9%, transparent);
			}

			.cleanSlate-scheduled-tasks {
				display: flex;
				flex-direction: column;
				gap: 2px;
				margin-inline: -12px;
			}

			.cleanSlate-scheduled-task {
				display: flex;
				align-items: center;
				gap: 20px;
				min-width: 0;
				padding-inline: 12px;
				border-radius: 10px;
			}

			.cleanSlate-scheduled-task:hover,
			.cleanSlate-scheduled-task:focus-within {
				background: color-mix(in srgb, var(--vscode-foreground) 5%, transparent);
			}

			.cleanSlate-scheduled-open {
				display: flex;
				flex: 1 1 auto;
				flex-direction: column;
				gap: 5px;
				min-width: 0;
				padding: 13px 0;
				border: 0;
				background: transparent;
				text-align: left;
			}

			.cleanSlate-scheduled-page .cleanSlate-scheduled-open:disabled {
				cursor: default;
			}

			.cleanSlate-scheduled-title,
			.cleanSlate-scheduled-when {
				overflow: hidden;
				text-overflow: ellipsis;
				white-space: nowrap;
			}

			.cleanSlate-scheduled-title {
				max-width: 100%;
				font-size: 14px;
				font-weight: 500;
				line-height: 20px;
			}

			.cleanSlate-scheduled-task.paused .cleanSlate-scheduled-title {
				color: var(--plugin-muted);
			}

			.cleanSlate-scheduled-meta {
				display: flex;
				align-items: center;
				gap: 6px;
				max-width: 100%;
				min-width: 0;
				font-size: 13px;
				line-height: 18px;
				color: var(--plugin-muted);
			}

			.cleanSlate-scheduled-result {
				display: inline-flex;
				align-items: center;
				gap: 7px;
				flex: 0 0 auto;
			}

			.cleanSlate-scheduled-result::before {
				content: '';
				width: 6px;
				height: 6px;
				border-radius: 50%;
				background: var(--scheduled-status, color-mix(in srgb, var(--plugin-muted) 55%, transparent));
			}

			.cleanSlate-scheduled-when:not(:empty)::before {
				content: '·';
				margin-right: 6px;
			}

			.cleanSlate-scheduled-result.scheduled-ok { --scheduled-status: var(--vscode-testing-iconPassed, #65b687); }
			.cleanSlate-scheduled-result.scheduled-error { --scheduled-status: var(--vscode-errorForeground, #f14c4c); color: var(--vscode-errorForeground, #f14c4c); }
			.cleanSlate-scheduled-result.scheduled-warning { --scheduled-status: var(--vscode-editorWarning-foreground, #cca700); }
			.cleanSlate-scheduled-result.scheduled-running { --scheduled-status: var(--vscode-progressBar-background, var(--vscode-focusBorder)); }

			/* The next run and the actions share one place: pointing at a row or
			   tabbing into it swaps the first for the second, so nothing moves. */
			.cleanSlate-scheduled-side {
				display: grid;
				flex: 0 0 auto;
				align-items: center;
				justify-items: end;
			}

			.cleanSlate-scheduled-side > * {
				grid-area: 1 / 1;
			}

			.cleanSlate-scheduled-next {
				font-size: 13px;
				/* Faded out, it still paints above the actions; let clicks through. */
				pointer-events: none;
				white-space: nowrap;
				color: var(--plugin-muted);
			}

			.cleanSlate-scheduled-actions {
				display: inline-flex;
				gap: 2px;
				margin-right: -6px;
				opacity: 0;
				/* A tap on the next run must not press a button nobody can see. */
				pointer-events: none;
			}

			.cleanSlate-scheduled-task:hover .cleanSlate-scheduled-actions,
			.cleanSlate-scheduled-task:focus-within .cleanSlate-scheduled-actions {
				opacity: 1;
				pointer-events: auto;
			}

			.cleanSlate-scheduled-task:hover .cleanSlate-scheduled-next,
			.cleanSlate-scheduled-task:focus-within .cleanSlate-scheduled-next {
				opacity: 0;
			}

			.cleanSlate-scheduled-action:hover {
				color: var(--vscode-foreground);
			}

			.cleanSlate-plugin-icon-button.cleanSlate-scheduled-action .codicon {
				font-size: 16px;
			}

			.cleanSlate-scheduled-empty {
				display: flex;
				flex-direction: column;
				gap: 4px;
				font-size: 13px;
			}

			.cleanSlate-scheduled-empty.hidden {
				display: none;
			}

			.cleanSlate-scheduled-empty strong {
				font-size: 15px;
				font-weight: 500;
				color: var(--vscode-foreground);
			}

			.cleanSlate-agent-manager-section-label.terminal-project-heading {
				display: flex;
				align-items: center;
				justify-content: space-between;
				padding-block: 6px 4px;
			}

			.terminal-project-heading .cleanSlate-workspace-terminal-action {
				width: 20px;
				height: 20px;
			}

			.terminal-mode .cleanSlate-agent-manager-project {
				grid-template-columns: 18px minmax(0, 1fr) 22px;
			}

			.terminal-mode .cleanSlate-agent-manager-project-new-chat {
				display: none;
			}

			.terminal-mode .cleanSlate-agent-manager-project.active:not(:hover):has(+ .cleanSlate-agent-manager-project-chats .cleanSlate-terminal-sidebar-tab.active) {
				background: transparent;
			}

			.cleanSlate-terminal-sidebar-tab {
				display: flex;
				align-items: center;
				gap: 8px;
				width: 100%;
				min-width: 0;
				min-height: 25px;
				padding: 0 8px;
				border: 0;
				border-radius: 5px;
				background: transparent;
				color: var(--cleanSlate-agent-manager-text-soft);
				font: inherit;
				font-size: 12px;
				text-align: left;
				cursor: pointer;
			}

			.cleanSlate-terminal-sidebar-tab:hover {
				background: var(--cleanSlate-agent-manager-hover-bg);
			}

			.cleanSlate-terminal-sidebar-tab.active {
				background: var(--cleanSlate-agent-manager-active-bg);
				color: var(--cleanSlate-agent-manager-text);
			}

			.cleanSlate-terminal-sidebar-tab .cleanSlate-terminal-mark {
				font-size: 13px;
			}

			.cleanSlate-terminal-sidebar-label {
				flex: 1;
				overflow: hidden;
				text-overflow: ellipsis;
				white-space: nowrap;
			}

			.cleanSlate-terminal-sidebar-count {
				color: var(--cleanSlate-agent-manager-text-muted);
				font-size: 11px;
				font-variant-numeric: tabular-nums;
			}

			.cleanSlate-agent-manager-project-group {
				min-width: 0;
				margin-bottom: 3px;
			}

			.cleanSlate-agent-manager-loading-group {
				padding: 2px 0 4px;
			}

			.cleanSlate-agent-manager-project-chats {
				min-width: 0;
				display: flex;
				flex-direction: column;
				gap: 1px;
				margin: 1px 8px 6px 20px;
			}

			.cleanSlate-agent-manager-project,
			.cleanSlate-agent-manager-session {
				display: grid;
				align-items: center;
				gap: 8px;
				min-height: 28px;
				padding: 3px 8px;
				position: relative;
			}

			.cleanSlate-agent-manager-project {
				grid-template-columns: 18px minmax(0, 1fr) 22px 22px;
				color: var(--cleanSlate-agent-manager-text);
			}

			.cleanSlate-agent-manager-session {
				/* Status indicators must not shift the title into a fixed grid track. */
				display: flex;
				padding-left: 12px;
			}

			.cleanSlate-agent-manager-session > .session-copy {
				flex: 1 1 0;
			}

			.session-meta {
				position: relative;
				min-width: 22px;
				flex: 0 0 22px;
				height: 20px;
				display: inline-flex;
				align-items: center;
				justify-content: flex-end;
			}

			/* The trailing slot stays empty until the row reveals Delete on hover. */
			.session-meta .cleanSlate-agent-manager-delete-chat {
				position: absolute;
				right: 0;
				top: 50%;
				transform: translateY(-50%);
			}

			.cleanSlate-agent-manager-project.cleanSlate-agent-manager-skeleton-row,
			.cleanSlate-agent-manager-session.cleanSlate-agent-manager-skeleton-row {
				pointer-events: none;
			}

			.cleanSlate-agent-manager-project.cleanSlate-agent-manager-skeleton-row {
				grid-template-columns: 18px minmax(0, 1fr) 22px;
				column-gap: 8px;
			}

			.cleanSlate-agent-manager-session.cleanSlate-agent-manager-skeleton-row {
				grid-template-columns: minmax(0, 1fr);
				padding-left: 8px;
			}

			.cleanSlate-agent-manager-project.cleanSlate-agent-manager-skeleton-row .project-copy,
			.cleanSlate-agent-manager-session.cleanSlate-agent-manager-skeleton-row .project-copy {
				min-width: 0;
			}

			.cleanSlate-agent-manager-nav-button:hover,
			.cleanSlate-agent-manager-project:hover,
			.cleanSlate-agent-manager-session:hover {
				background: var(--cleanSlate-agent-manager-card-hover-bg);
				color: var(--cleanSlate-agent-manager-text);
			}

			.cleanSlate-agent-manager-nav-button.active {
				background: var(--cleanSlate-agent-manager-active-bg);
				color: var(--cleanSlate-agent-manager-text);
			}

			/* A page covers the chat, so only the page's own row reads as open. */
			.page-open .cleanSlate-agent-manager-session.active:not(:hover) {
				background: transparent;
			}

			.cleanSlate-agent-manager-nav-button:focus-visible,
			.cleanSlate-agent-manager-project:focus-visible,
			.cleanSlate-agent-manager-session:focus-visible,
			.cleanSlate-agent-manager-nav-toggle-left:focus-visible,
			.cleanSlate-agent-manager-nav-toggle-inline:focus-visible {
				outline: none !important;
				box-shadow: none !important;
			}

			.cleanSlate-agent-manager-project.active {
				background: var(--cleanSlate-agent-manager-project-active-bg);
				color: var(--cleanSlate-agent-manager-text);
			}

			.cleanSlate-agent-manager-project.active.has-active-session {
				background: transparent;
			}

			.cleanSlate-agent-manager-project.active.has-active-session:hover {
				background: var(--cleanSlate-agent-manager-card-hover-bg);
			}

			.cleanSlate-agent-manager-project.has-active-session:not(.active) {
				color: var(--cleanSlate-agent-manager-text);
			}

			.cleanSlate-agent-manager-session.active {
				background: var(--cleanSlate-agent-manager-active-bg);
				color: var(--cleanSlate-agent-manager-text);
				box-shadow: none;
			}

			.cleanSlate-agent-manager-session.active::before {
				content: none;
			}

		.cleanSlate-agent-manager-session-loading {
			flex: 0 0 18px;
			display: inline-flex;
			align-items: center;
			justify-content: center;
			color: var(--vscode-focusBorder);
		}

		.cleanSlate-agent-manager-session-running {
			width: 18px;
			flex: 0 0 18px;
			height: 18px;
			display: none;
			align-items: center;
			justify-content: center;
			color: var(--vscode-progressBar-background, var(--vscode-focusBorder));
			font-size: 13px;
			line-height: 1;
			opacity: 0;
			pointer-events: none;
		}

		.cleanSlate-agent-manager-session.running .cleanSlate-agent-manager-session-running {
			display: inline-flex;
			opacity: 0.9;
		}

			.project-icon {
				width: 18px;
				height: 18px;
				display: inline-flex;
				align-items: center;
				justify-content: center;
				color: currentColor;
				font-size: 15px;
				line-height: 1;
				opacity: 0.68;
			}

			.cleanSlate-agent-manager-project.active .project-icon,
			.cleanSlate-agent-manager-project.has-active-session .project-icon {
				opacity: 0.9;
			}

		.project-copy,
		.session-copy {
			min-width: 0;
			display: flex;
			flex-direction: column;
			gap: 1px;
		}

		.project-title,
		.session-title {
			min-width: 0;
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}

			.project-title,
			.session-title {
				font-size: 13px;
				line-height: 1.3;
				color: currentColor;
			}

			.project-title {
				font-weight: 500;
			}

			.session-title {
				font-weight: 400;
			}

		.cleanSlate-agent-manager-empty {
			font-size: 11px;
			color: var(--cleanSlate-agent-manager-text-muted);
		}

		.cleanSlate-agent-manager-empty {
			padding: 8px 10px;
		}

		.cleanSlate-agent-manager-project-menu,
		.cleanSlate-agent-manager-project-new-chat,
		.cleanSlate-agent-manager-delete-chat {
				width: 20px;
				height: 20px;
			display: inline-flex;
			align-items: center;
			justify-content: center;
				border-radius: 6px;
				color: var(--cleanSlate-agent-manager-text-muted);
				opacity: 0;
				transition: background-color 120ms ease, color 120ms ease, opacity 120ms ease;
			}

		.cleanSlate-agent-manager-project:hover .cleanSlate-agent-manager-project-new-chat,
		.cleanSlate-agent-manager-project:focus-visible .cleanSlate-agent-manager-project-new-chat,
		.cleanSlate-agent-manager-project:hover .cleanSlate-agent-manager-project-menu,
		.cleanSlate-agent-manager-project:focus-visible .cleanSlate-agent-manager-project-menu,
		.cleanSlate-agent-manager-session:hover .cleanSlate-agent-manager-delete-chat,
		.cleanSlate-agent-manager-session:focus-visible .cleanSlate-agent-manager-delete-chat {
			opacity: 1;
		}

		.cleanSlate-agent-manager-project-menu:hover,
		.cleanSlate-agent-manager-project-new-chat:hover,
		.cleanSlate-agent-manager-delete-chat:hover {
			background: var(--cleanSlate-agent-manager-card-hover-bg);
		}

		.cleanSlate-agent-manager-project-new-chat:hover {
			color: var(--cleanSlate-agent-manager-text);
			opacity: 1;
		}

		.cleanSlate-agent-manager-project-new-chat {
			width: 18px;
			height: 18px;
			border-radius: 5px;
			font-size: 13px;
		}

		.cleanSlate-agent-manager-delete-chat:hover {
			color: var(--vscode-errorForeground);
		}

		.cleanSlate-agent-manager-footer {
			flex: 0 0 auto;
			position: relative;
			padding-top: 8px;
			border-top: 1px solid var(--cleanSlate-agent-manager-border);
		}

		/* Account + settings share one compact row. */
		.cleanSlate-agent-manager-footer-row {
			display: flex;
			align-items: center;
			gap: 2px;
			min-width: 0;
		}

		.cleanSlate-agent-manager-footer-row .cleanSlate-agent-manager-account {
			flex: 1 1 auto;
			min-width: 0;
			position: relative;
		}

		/* Sole cue that a pending update is parked inside the account popover. Trailing
		   rather than over the avatar, which can be a photo — a badge on top of one reads
		   as a presence indicator. Accent blue so it carries against the muted footer. */
		/* Parent in the selector to out-weigh the nav-button codicon rule above, which
		   would otherwise fix the size. Colour is left to inherit with the rest of the
		   footer row. */
		.cleanSlate-agent-manager-nav-button > .cleanSlate-agent-manager-account-update-badge {
			flex: 0 0 auto;
			display: inline-flex;
			align-items: center;
			justify-content: center;
			width: 20px;
			height: 20px;
			margin-left: auto;
			border-radius: 6px;
			font-size: 15px;
		}

		.cleanSlate-agent-manager-account-update-badge.hidden {
			display: none;
		}

		.cleanSlate-agent-manager-footer-settings {
			flex: 0 0 auto;
			width: 30px;
			height: 30px;
			display: inline-flex;
			align-items: center;
			justify-content: center;
			border: 0;
			border-radius: var(--cleanSlate-agent-manager-row-radius);
			background: transparent;
			color: var(--cleanSlate-agent-manager-text-muted);
			cursor: pointer;
			padding: 0;
			font-size: 15px;
			transition: background-color 120ms ease, color 120ms ease;
		}

		.cleanSlate-agent-manager-footer-settings:hover {
			background: var(--cleanSlate-agent-manager-card-hover-bg);
			color: var(--cleanSlate-agent-manager-text);
		}

		.cleanSlate-agent-manager-account.hidden {
			display: none;
		}

		.cleanSlate-agent-manager-account-avatar {
			width: 20px;
			height: 20px;
			display: inline-flex;
			align-items: center;
			justify-content: center;
			flex: 0 0 auto;
			border-radius: 50%;
			background-position: center;
			background-size: cover;
			font-size: 18px;
		}

		.cleanSlate-agent-manager-account-avatar.has-image {
			box-shadow: inset 0 0 0 1px var(--cleanSlate-agent-manager-border);
		}

		.cleanSlate-agent-manager-account-name {
			min-width: 0;
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}

		.cleanSlate-agent-manager-account-popover {
			position: absolute;
			left: 0;
			right: 0;
			bottom: calc(100% + 8px);
			z-index: 20;
			padding: 12px;
			border: 1px solid var(--cleanSlate-agent-manager-border);
			border-radius: 10px;
			background: var(--vscode-menu-background);
			color: var(--vscode-menu-foreground);
			box-shadow: 0 8px 24px var(--vscode-widget-shadow);
		}

		.cleanSlate-agent-manager-account-popover.hidden,
		.cleanSlate-agent-manager-account-email.hidden,
		.cleanSlate-agent-manager-account-signed-in.hidden,
		.cleanSlate-agent-manager-account-signed-out.hidden,
		.cleanSlate-agent-manager-account-actions.hidden,
		.cleanSlate-agent-manager-account-confirm.hidden {
			display: none;
		}

		.cleanSlate-agent-manager-account-summary {
			display: flex;
			align-items: center;
			gap: 10px;
			min-width: 0;
			padding-bottom: 10px;
		}

		.cleanSlate-agent-manager-account-summary .cleanSlate-agent-manager-account-avatar {
			width: 30px;
			height: 30px;
			font-size: 24px;
		}

		.cleanSlate-agent-manager-account-identity {
			min-width: 0;
		}

		.cleanSlate-agent-manager-account-popover-name,
		.cleanSlate-agent-manager-account-email {
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}

		.cleanSlate-agent-manager-account-popover-name {
			font-size: 13px;
			font-weight: 600;
		}

		.cleanSlate-agent-manager-account-email {
			margin-top: 2px;
			color: var(--cleanSlate-agent-manager-text-muted);
			font-size: 11px;
		}

		.cleanSlate-agent-manager-account-actions,
		.cleanSlate-agent-manager-account-update-actions {
			padding-top: 8px;
			border-top: 1px solid var(--cleanSlate-agent-manager-border);
		}

		/* Sits below the account block and stays put while the sign-out confirmation
		   swaps in above it, so the row does not jump. */
		.cleanSlate-agent-manager-account-update-actions {
			margin-top: 8px;
		}

		.cleanSlate-agent-manager-account-action:disabled {
			opacity: .6;
			cursor: default;
		}

		.cleanSlate-agent-manager-account-action:disabled:hover {
			background: transparent;
			color: inherit;
		}

		.cleanSlate-agent-manager-account-action {
			width: 100%;
			height: 30px;
			display: flex;
			align-items: center;
			gap: 8px;
			padding: 0 8px;
			border: 0;
			border-radius: 6px;
			background: transparent;
			color: inherit;
			font-family: var(--vscode-font-family);
			text-align: left;
			cursor: pointer;
		}

		.cleanSlate-agent-manager-account-action:hover,
		.cleanSlate-agent-manager-account-action:focus-visible {
			background: var(--vscode-menu-selectionBackground);
			color: var(--vscode-menu-selectionForeground);
			outline: 0;
		}

		.cleanSlate-agent-manager-account-confirm > span {
			display: block;
			margin-bottom: 10px;
			font-size: 12px;
		}

		.cleanSlate-agent-manager-account-confirm-actions {
			display: flex;
			justify-content: flex-end;
			gap: 6px;
		}

		.cleanSlate-agent-manager-account-confirm-actions button {
			height: 28px;
			padding: 0 10px;
			border: 1px solid var(--vscode-button-border, transparent);
			border-radius: 5px;
			background: var(--vscode-button-secondaryBackground);
			color: var(--vscode-button-secondaryForeground);
			font-family: var(--vscode-font-family);
			cursor: pointer;
		}

		.cleanSlate-agent-manager-account-confirm-actions button.primary {
			background: var(--vscode-button-background);
			color: var(--vscode-button-foreground);
		}

		.cleanSlate-agent-manager-account-signed-out-message {
			margin-bottom: 10px;
			color: var(--cleanSlate-agent-manager-text-muted);
			font-size: 12px;
			line-height: 1.4;
		}

		.cleanSlate-agent-manager-account-sign-in {
			width: 100%;
			height: 30px;
			border: 1px solid var(--vscode-button-border, transparent);
			border-radius: 5px;
			background: var(--vscode-button-background);
			color: var(--vscode-button-foreground);
			font-family: var(--vscode-font-family);
			cursor: pointer;
		}

			.cleanSlate-agent-manager-header {
				flex: 0 0 52px;
				min-width: 0;
				display: flex;
				align-items: center;
				justify-content: space-between;
				gap: 8px;
				padding: 0 12px 0 16px;
				box-sizing: border-box;
				border-bottom: 1px solid var(--cleanSlate-agent-manager-border);
				background: var(--cleanSlate-agent-manager-surface-bg);
			}

			.cleanSlate-agent-manager-header.in-window-titlebar {
				flex: 1 1 auto;
				width: 100%;
				height: 100%;
				padding: 0 12px 0 var(--cleanSlate-agent-manager-titlebar-content-left);
				border-bottom: 0;
				background: transparent;
				-webkit-app-region: no-drag;
			}

		.cleanSlate-agent-manager-titlebar {
			min-width: 0;
			flex: 1 1 auto;
			display: flex;
			align-items: center;
			gap: 6px;
			color: var(--cleanSlate-agent-manager-text);
		}

		.cleanSlate-agent-manager-thread-tabs {
			display: flex;
			align-items: center;
			gap: 6px;
			min-width: 0;
			max-width: calc(100% - 72px);
			overflow-x: auto;
			scrollbar-width: none;
			-webkit-app-region: no-drag;
		}

		.cleanSlate-agent-manager-thread-tabs::-webkit-scrollbar {
			display: none;
		}

		.cleanSlate-agent-manager-thread-tab {
			display: flex;
			align-items: center;
			flex: 0 1 220px;
			width: 220px;
			min-width: 120px;
			height: 30px;
			box-sizing: border-box;
			border: 1px solid transparent;
			border-radius: 8px;
			background: color-mix(in srgb, var(--cleanSlate-agent-manager-text) 4%, transparent);
			color: var(--cleanSlate-agent-manager-text-muted);
			-webkit-app-region: no-drag;
		}

		.cleanSlate-agent-manager-thread-tab:hover {
			background: var(--cleanSlate-agent-manager-hover-bg);
		}

		.cleanSlate-agent-manager-thread-tab.active {
			border-color: var(--cleanSlate-agent-manager-border);
			background: var(--cleanSlate-agent-manager-active-bg);
			color: var(--cleanSlate-agent-manager-text);
		}

		.cleanSlate-agent-manager-thread-select {
			display: flex;
			align-items: center;
			gap: 8px;
			flex: 1 1 auto;
			min-width: 0;
			height: 100%;
			padding: 0 8px 0 10px;
			border: 0;
			border-radius: 7px;
			background: transparent;
			color: inherit;
			font-family: var(--vscode-font-family);
			font-size: 12px;
			text-align: left;
			cursor: pointer;
		}

		.cleanSlate-agent-manager-thread-label {
			min-width: 0;
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}

		.cleanSlate-agent-manager-thread-icon {
			flex: 0 0 auto;
			font-size: 14px;
		}

		.cleanSlate-agent-manager-thread-close,
		.cleanSlate-agent-manager-new-thread,
		.cleanSlate-agent-manager-new-browser,
		.cleanSlate-agent-manager-terminal-launcher {
			display: inline-flex;
			align-items: center;
			justify-content: center;
			flex: 0 0 auto;
			border: 0;
			border-radius: 6px;
			background: transparent;
			color: var(--cleanSlate-agent-manager-text-muted);
			cursor: pointer;
			padding: 0;
			-webkit-app-region: no-drag;
		}

		.cleanSlate-agent-manager-thread-close {
			width: 22px;
			height: 22px;
			margin-right: 3px;
			opacity: 0;
		}

		.cleanSlate-agent-manager-thread-tab:hover .cleanSlate-agent-manager-thread-close,
		.cleanSlate-agent-manager-thread-tab:focus-within .cleanSlate-agent-manager-thread-close,
		.cleanSlate-agent-manager-thread-tab.active .cleanSlate-agent-manager-thread-close {
			opacity: 1;
		}

		.cleanSlate-agent-manager-new-thread,
		.cleanSlate-agent-manager-new-browser,
		.cleanSlate-agent-manager-terminal-launcher {
			width: 30px;
			height: 30px;
		}

		.cleanSlate-agent-manager-thread-close:hover,
		.cleanSlate-agent-manager-new-thread:hover,
		.cleanSlate-agent-manager-new-browser:hover,
		.cleanSlate-agent-manager-terminal-launcher:hover {
			background: var(--cleanSlate-agent-manager-hover-bg);
			color: var(--cleanSlate-agent-manager-text);
		}

		.cleanSlate-agent-manager-surface .cleanSlate-agent-manager-thread-select:focus-visible,
		.cleanSlate-agent-manager-surface .cleanSlate-agent-manager-thread-close:focus-visible,
		.cleanSlate-agent-manager-surface .cleanSlate-agent-manager-new-thread:focus-visible,
		.cleanSlate-agent-manager-surface .cleanSlate-agent-manager-new-browser:focus-visible,
		.cleanSlate-agent-manager-surface .cleanSlate-agent-manager-terminal-launcher:focus-visible,
		.cleanSlate-agent-manager-surface .cleanSlate-terminal-sidebar-tab:focus-visible,
		.cleanSlate-agent-manager-surface .cleanSlate-workspace-terminal-project:focus-visible,
		.cleanSlate-agent-manager-surface .cleanSlate-workspace-terminal-action:focus-visible {
			outline: 1px solid var(--vscode-focusBorder) !important;
			outline-offset: -2px;
		}

		.cleanSlate-agent-manager-chat[hidden],
		.cleanSlate-workspace-terminals[hidden],
		.cleanSlate-workspace-terminal-toolbar[hidden],
		.cleanSlate-workspace-terminal-action[hidden],
		.cleanSlate-workspace-browser[hidden],
		.cleanSlate-workspace-browser-message[hidden],
		.cleanSlate-browser-start[hidden],
		.cleanSlate-workspace-browser-address[hidden],
		.cleanSlate-agent-manager-thread-close[hidden] {
			display: none !important;
		}

		.cleanSlate-workspace-terminals,
		.cleanSlate-workspace-terminal-pane {
			display: flex;
			flex-direction: column;
			min-width: 0;
			min-height: 0;
			overflow: hidden;
		}

		.cleanSlate-workspace-terminals {
			flex: 1;
			border-radius: inherit;
		}

		.cleanSlate-workspace-terminal-toolbar-host {
			display: none;
			flex: 1 1 0;
			min-width: 0;
		}

		.cleanSlate-workspace-terminal-toolbar-host:has(> .cleanSlate-workspace-terminal-toolbar:not([hidden])) {
			display: flex;
			align-self: stretch;
		}

		.cleanSlate-agent-manager-header:has(> .cleanSlate-workspace-terminal-toolbar-host > :not([hidden])) > .cleanSlate-agent-manager-titlebar,
		.terminal-mode .cleanSlate-agent-manager-header-actions > .cleanSlate-agent-manager-right-tab-add {
			display: none;
		}

		.cleanSlate-workspace-terminal-toolbar {
			display: flex;
			align-items: center;
			flex: 1 1 auto;
			min-width: 0;
			gap: 6px;
		}

		.cleanSlate-agent-manager-surface.terminal-mode {
			--cleanSlate-terminal-background: var(--vscode-terminal-background, var(--cleanSlate-agent-manager-panel-bg));
			--cleanSlate-terminal-chrome: color-mix(in srgb, var(--cleanSlate-agent-manager-text) 6%, var(--cleanSlate-terminal-background));
		}

		.cleanSlate-workspace-terminal-project-title,
		.cleanSlate-workspace-terminal-pane-title,
		.cleanSlate-workspace-terminal-pane-directory,
		.cleanSlate-workspace-terminal-pane-branch {
			min-width: 0;
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}

		.cleanSlate-workspace-terminal-project {
			display: inline-flex;
			align-items: center;
			gap: 7px;
			flex: 0 1 auto;
			min-width: 0;
			max-width: min(190px, 38%);
			height: 29px;
			padding: 0 9px;
			border: 1px solid transparent;
			border-radius: 7px;
			background: color-mix(in srgb, var(--cleanSlate-agent-manager-text) 8%, var(--cleanSlate-agent-manager-surface-bg));
			color: var(--cleanSlate-agent-manager-text);
			font: 500 12px var(--vscode-font-family);
			cursor: pointer;
			-webkit-app-region: no-drag;
		}

		.cleanSlate-workspace-terminal-project:hover {
			background: color-mix(in srgb, var(--cleanSlate-agent-manager-text) 12%, var(--cleanSlate-agent-manager-surface-bg));
		}

		.cleanSlate-workspace-terminal-project .codicon {
			flex: 0 0 auto;
			font-size: 13px;
			color: var(--cleanSlate-agent-manager-text-muted);
		}

		.cleanSlate-workspace-terminal-tabs {
			flex: 0 1 auto;
			align-self: stretch;
			align-items: flex-end;
			max-width: none;
			gap: 4px;
		}

		.cleanSlate-workspace-terminal-tabs:empty {
			display: none;
		}

		.cleanSlate-workspace-terminal-tabs .cleanSlate-agent-manager-thread-tab {
			flex: 0 0 auto;
			width: auto;
			min-width: 0;
			max-width: 248px;
			height: 35px;
			border-radius: 9px 9px 0 0;
			background: transparent;
		}

		.cleanSlate-workspace-terminal-tabs .cleanSlate-agent-manager-thread-tab:only-child {
			flex-shrink: 1;
		}

		.cleanSlate-workspace-terminal-tabs .cleanSlate-agent-manager-thread-tab:hover {
			background: color-mix(in srgb, var(--cleanSlate-agent-manager-text) 8%, var(--cleanSlate-agent-manager-surface-bg));
		}

		.cleanSlate-workspace-terminal-tabs .cleanSlate-agent-manager-thread-tab.active {
			border-color: var(--vscode-contrastBorder, transparent);
			background: var(--cleanSlate-terminal-chrome);
		}

		.cleanSlate-workspace-terminal-tabs .cleanSlate-agent-manager-thread-select {
			gap: 8px;
			padding-inline: 10px 5px;
			font-weight: 500;
		}

		.cleanSlate-workspace-terminal-tabs .cleanSlate-agent-manager-thread-close {
			width: 19px;
			height: 19px;
			margin-right: 4px;
			border-radius: 4px;
		}

		.cleanSlate-terminal-mark {
			display: inline-grid;
			place-items: center;
			flex: 0 0 auto;
			width: 15px;
			height: 15px;
			font-size: 14px;
			color: var(--cleanSlate-agent-manager-text-muted);
		}

		.cleanSlate-terminal-mark[data-terminal-agent] {
			background-color: currentColor;
			mask-repeat: no-repeat;
			mask-position: center;
			mask-size: contain;
			color: var(--cleanSlate-agent-manager-text);
		}

		.cleanSlate-terminal-mark[data-terminal-agent="claude"] {
			color: #cc795d;
		}

		.cleanSlate-terminal-mark[data-terminal-agent="cleanslate"] {
			/* The app icon includes transparent padding around the faceted mark. */
			mask-size: 210%;
			mask-mode: luminance;
		}

		.cleanSlate-workspace-terminal-actions,
		.cleanSlate-workspace-terminal-pane-actions {
			display: flex;
			gap: 2px;
			flex: 0 0 auto;
		}

		.cleanSlate-workspace-terminal-actions {
			margin-inline-start: auto;
		}

		.cleanSlate-workspace-terminal-action {
			display: inline-grid;
			place-items: center;
			flex: 0 0 auto;
			width: 24px;
			height: 24px;
			padding: 0;
			border: 0;
			border-radius: 5px;
			background: transparent;
			color: var(--cleanSlate-agent-manager-text-muted);
			cursor: pointer;
			-webkit-app-region: no-drag;
		}

		.cleanSlate-workspace-terminal-action:hover {
			background: var(--cleanSlate-agent-manager-hover-bg);
			color: var(--cleanSlate-agent-manager-text);
		}

		.cleanSlate-workspace-terminal-viewport,
		.cleanSlate-workspace-terminal-host {
			position: relative;
			flex: 1 1 0;
			min-width: 0;
			min-height: 0;
			background: var(--cleanSlate-terminal-background);
		}

		.cleanSlate-workspace-terminal-viewport {
			overflow: auto;
			border: 1px solid var(--cleanSlate-agent-manager-border);
			border-radius: inherit;
		}

		.cleanSlate-workspace-terminal-host {
			margin: 4px 7px 3px;
			overflow: hidden;
		}

		.cleanSlate-workspace-terminal-pane {
			width: 100%;
			height: 100%;
		}

		.cleanSlate-workspace-terminal-pane-header {
			display: flex;
			align-items: center;
			gap: 7px;
			flex: 0 0 34px;
			min-width: 0;
			padding: 0 6px 0 10px;
			border-bottom: 1px solid var(--cleanSlate-agent-manager-border);
			background: var(--cleanSlate-agent-manager-surface-bg);
			font-size: 12px;
			color: var(--cleanSlate-agent-manager-text-muted);
		}

		.cleanSlate-workspace-terminal-pane.active .cleanSlate-workspace-terminal-pane-header {
			background: var(--cleanSlate-terminal-chrome);
		}

		.cleanSlate-workspace-terminal-pane-title {
			flex: 0 1 auto;
			font-weight: 600;
		}

		.cleanSlate-workspace-terminal-pane-context {
			display: flex;
			align-items: baseline;
			flex: 1 1 0;
			min-width: 0;
			color: var(--cleanSlate-agent-manager-text-muted);
		}

		.cleanSlate-workspace-terminal-pane-directory {
			direction: rtl;
			text-align: left;
		}

		.cleanSlate-workspace-terminal-pane-branch {
			max-width: 60%;
		}

		.cleanSlate-workspace-terminal-pane-branch:empty {
			display: none;
		}

		.cleanSlate-workspace-terminal-pane-branch::before {
			content: '·';
			margin-inline: 6px;
		}

		.cleanSlate-workspace-terminal-pane.active .cleanSlate-workspace-terminal-pane-title {
			color: var(--cleanSlate-agent-manager-text);
		}

		.cleanSlate-workspace-terminal-viewport .monaco-sash:not(.hover):not(.active)::before {
			background: var(--cleanSlate-agent-manager-border);
		}

		.cleanSlate-workspace-terminal-viewport .monaco-sash.vertical:not(.hover):not(.active)::before {
			width: 1px;
			left: calc(50% - .5px);
		}

		.cleanSlate-workspace-terminal-viewport .monaco-sash.horizontal:not(.hover):not(.active)::before {
			height: 1px;
			top: calc(50% - .5px);
		}

		.cleanSlate-workspace-terminal-status {
			display: grid;
			place-items: center;
			min-height: 100%;
			padding: 12px;
			box-sizing: border-box;
			color: var(--cleanSlate-agent-manager-text-muted);
			font-size: 12px;
		}

		.cleanSlate-workspace-browser {
			display: flex;
			flex: 1 1 0;
			flex-direction: column;
			min-width: 0;
			min-height: 0;
			overflow: hidden;
			background: var(--cleanSlate-agent-manager-surface-bg);
		}

		.cleanSlate-agent-manager-surface.browser-mode,
		.browser-mode .cleanSlate-agent-manager-integrated-titlebar-main { background: var(--cleanSlate-agent-manager-nav-bg); }

		.cleanSlate-agent-manager-right-pane.browser-chat {
			border-radius: var(--cleanSlate-workspace-canvas-radius);
		}

		.integrated-titlebar.browser-mode > .cleanSlate-agent-manager-right-pane.browser-chat {
			margin: 0 var(--cleanSlate-workspace-canvas-inset) var(--cleanSlate-workspace-canvas-inset) 0;
		}

		.cleanSlate-workspace-browser-toolbar {
			display: flex;
			align-items: center;
			gap: 4px;
			flex: 0 0 40px;
			padding: 4px 14px;
			border-bottom: 1px solid transparent;
		}

		.cleanSlate-workspace-browser-address {
			display: flex;
			align-items: center;
			gap: 8px;
			flex: 1 1 auto;
			min-width: 0;
			max-width: 720px;
			height: 30px;
			padding: 0 10px;
			margin: 0 auto;
			border: 1px solid transparent;
			border-radius: 8px;
			background: color-mix(in srgb, var(--cleanSlate-agent-manager-text) 4%, transparent);
			color: var(--cleanSlate-agent-manager-text-muted);
		}

		.cleanSlate-workspace-browser-toolbar .cleanSlate-browser-chat-button {
			display: inline-flex;
			align-items: center;
			gap: 6px;
			width: auto;
			padding: 5px 9px;
			white-space: nowrap;
		}

		.cleanSlate-workspace-browser-toolbar .cleanSlate-browser-chat-button.active {
			background: color-mix(in srgb, var(--vscode-focusBorder) 15%, transparent);
		}

		.cleanSlate-workspace-browser-address:focus-within {
			border-color: var(--vscode-focusBorder);
		}

		.cleanSlate-workspace-browser-address input {
			flex: 1 1 auto;
			min-width: 0;
			height: 100%;
			padding: 0;
			border: 0;
			outline: none;
			background: transparent;
			color: var(--cleanSlate-agent-manager-text);
			font: inherit;
		}

		.cleanSlate-workspace-browser-viewport {
			position: relative;
			flex: 1 1 0;
			min-width: 0;
			min-height: 0;
			margin: 0 6px 6px;
			border-radius: 8px;
			overflow: hidden;
		}

		.cleanSlate-workspace-browser-message {
			position: absolute;
			inset: 0;
			display: flex;
			flex-direction: column;
			align-items: center;
			justify-content: center;
			gap: 12px;
			height: 100%;
			padding: 32px;
			box-sizing: border-box;
			color: var(--cleanSlate-agent-manager-text-muted);
			text-align: center;
		}

		.cleanSlate-workspace-browser-message > .codicon { font-size: 36px; }
		.cleanSlate-workspace-browser-message h2 { margin: 0; font-size: 20px; font-weight: 500; color: var(--cleanSlate-agent-manager-text); }
		.cleanSlate-workspace-browser-message p { margin: 0; font-size: 13px; }

		.cleanSlate-workspace-browser.loading .cleanSlate-workspace-browser-address > .codicon {
			color: var(--vscode-textLink-foreground);
		}

		.cleanSlate-workspace-browser.new-tab .cleanSlate-workspace-browser-toolbar {
			border-bottom-color: transparent;
		}

		.cleanSlate-workspace-browser.new-tab .cleanSlate-workspace-browser-toolbar > button:last-child {
			margin-left: auto;
		}

		.cleanSlate-browser-start {
			display: flex;
			flex-direction: column;
			align-items: center;
			justify-content: center;
			height: 100%;
			padding: 32px 28px;
			box-sizing: border-box;
			overflow-y: auto;
			background: var(--cleanSlate-agent-manager-surface-bg);
			animation: cleanSlateBrowserStartIn 160ms ease-out;
		}

		.cleanSlate-browser-start-search {
			display: flex;
			flex: 0 0 auto;
			flex-direction: column;
			width: min(100%, 680px);
			padding: 16px;
			box-sizing: border-box;
			border: 1px solid color-mix(in srgb, var(--cleanSlate-agent-manager-text) 10%, transparent);
			border-radius: 22px;
			background: var(--cleanSlate-agent-manager-card-bg);
			box-shadow: 0 12px 40px var(--vscode-widget-shadow);
		}

		.cleanSlate-browser-start-search:focus-within {
			border-color: color-mix(in srgb, var(--cleanSlate-agent-manager-text) 14%, transparent);
		}

		.cleanSlate-browser-start-search-row {
			display: flex;
			align-items: center;
			gap: 12px;
			padding: 0 6px;
		}

		.cleanSlate-browser-start-search-row > .codicon {
			color: var(--cleanSlate-agent-manager-text-muted);
			font-size: 20px;
		}

		.cleanSlate-browser-start-search input {
			flex: 1;
			min-width: 0;
			height: 32px;
			padding: 0;
			border: 0;
			outline: 0;
			background: transparent;
			color: var(--cleanSlate-agent-manager-text);
			font: 17px var(--vscode-font-family);
		}

		.cleanSlate-browser-start-search input::placeholder,
		.cleanSlate-browser-tab-search input::placeholder,
		.cleanSlate-workspace-browser-address input::placeholder {
			color: var(--cleanSlate-agent-manager-text-muted);
			opacity: .9;
		}

		.cleanSlate-browser-start-submit {
			display: grid;
			place-items: center;
			flex: 0 0 auto;
			width: 32px;
			height: 32px;
			border: 0;
			border-radius: 50%;
			background: color-mix(in srgb, var(--cleanSlate-agent-manager-text) 10%, transparent);
			color: var(--cleanSlate-agent-manager-text);
			cursor: pointer;
		}

		.cleanSlate-browser-start-submit:hover:enabled { background: color-mix(in srgb, var(--cleanSlate-agent-manager-text) 20%, transparent); }
		.cleanSlate-browser-start-submit:disabled { opacity: .4; cursor: default; }
		.cleanSlate-browser-start-results { display: flex; flex-direction: column; gap: 2px; margin-top: 12px; }
		.cleanSlate-browser-start-results[hidden] { display: none; }
		.cleanSlate-browser-suggestion { display: flex; align-items: center; gap: 12px; width: 100%; min-width: 0; min-height: 40px; padding: 4px 6px; border: 0; border-radius: 8px; background: transparent; color: var(--cleanSlate-agent-manager-text); font: 14px var(--vscode-font-family); cursor: pointer; text-align: left; }
		.cleanSlate-browser-suggestion:hover,
		.cleanSlate-browser-suggestion[aria-selected="true"] { background: var(--cleanSlate-agent-manager-hover-bg); }
		.cleanSlate-browser-suggestion-copy { display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1; }
		.cleanSlate-browser-suggestion-copy > * { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
		.cleanSlate-browser-suggestion-copy small { color: var(--cleanSlate-agent-manager-text-muted); font-size: 11px; }
		.cleanSlate-browser-suggestion-action { flex: 0 0 auto; color: var(--cleanSlate-agent-manager-text-muted); font-size: 11px; }
		.cleanSlate-browser-site-icon { display: inline-grid; place-items: center; flex: 0 0 auto; width: 20px; height: 20px; border-radius: 5px; background: color-mix(in srgb, var(--cleanSlate-agent-manager-text) 6%, transparent); color: var(--cleanSlate-agent-manager-text-soft); font: 600 11px var(--vscode-font-family); }
		.cleanSlate-agent-manager-surface .cleanSlate-browser-site-icon.codicon { display: inline-flex; align-items: center; justify-content: center; }
		.cleanSlate-browser-site-icon img { width: 16px; height: 16px; object-fit: contain; border-radius: 3px; }
		.cleanSlate-agent-manager-surface .cleanSlate-browser-start button:focus-visible { outline: 1px solid var(--vscode-focusBorder) !important; outline-offset: 2px; }
		@keyframes cleanSlateBrowserStartIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
		@media (max-height: 640px) {
			.cleanSlate-browser-start { justify-content: safe center; padding: 20px; }
		}

		.cleanSlate-browser-sidebar {
			display: none;
			min-height: 0;
			flex: 1 1 auto;
			flex-direction: column;
			gap: 6px;
		}

		.browser-mode .cleanSlate-agent-manager-nav > :not(.cleanSlate-browser-sidebar):not(.cleanSlate-agent-manager-footer) {
			display: none;
		}

		.browser-mode .cleanSlate-browser-sidebar { display: flex; overflow-y: auto; overflow-x: hidden; scrollbar-gutter: stable; overscroll-behavior-y: contain; }
		.cleanSlate-browser-sidebar > * { flex-shrink: 0; }
		.cleanSlate-browser-space { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 34px; margin: 0 2px 4px; padding-left: 8px; }
		.cleanSlate-browser-space > span { font-size: 13px; font-weight: 600; color: var(--cleanSlate-agent-manager-text); }

		.cleanSlate-browser-return,
		.cleanSlate-browser-new-tab {
			display: flex;
			align-items: center;
			gap: 9px;
			flex: 0 0 auto;
			height: 32px;
			padding: 0 10px;
			border: 0;
			border-radius: 8px;
			background: transparent;
			color: var(--cleanSlate-agent-manager-text-muted);
			font: inherit;
			cursor: pointer;
			text-align: left;
		}
		.cleanSlate-browser-return { font-size: 11px; gap: 5px; height: 26px; padding: 0 7px; }
		.cleanSlate-browser-return .codicon { font-size: 13px; }
		.cleanSlate-browser-new-tab { width: 100%; }
		.cleanSlate-browser-import { margin-top: auto; font-size: 12px; }
		.cleanSlate-browser-bookmarks { min-width: 0; flex: 0 0 auto; font-size: 12px; }
		.cleanSlate-browser-bookmarks summary { display: flex; align-items: center; gap: 7px; min-height: 34px; box-sizing: border-box; padding: 7px 6px; border-radius: 7px; list-style: none; cursor: pointer; user-select: none; color: var(--cleanSlate-agent-manager-text-muted); transition: background 120ms ease, color 120ms ease; }
		.cleanSlate-browser-bookmarks summary::-webkit-details-marker { display: none; }
		.cleanSlate-browser-bookmarks summary:hover { background: var(--cleanSlate-agent-manager-hover-bg); color: var(--cleanSlate-agent-manager-text); }
		.cleanSlate-browser-bookmarks summary:active { background: color-mix(in srgb, var(--cleanSlate-agent-manager-text) 12%, transparent); }
		.cleanSlate-browser-bookmarks summary:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -2px; }
		.cleanSlate-browser-bookmarks summary > .codicon { flex: 0 0 16px; font-size: 16px; transition: transform 200ms cubic-bezier(0.2, 0, 0, 1); }
		.cleanSlate-browser-bookmarks details[open]:not(.cleanSlate-browser-library-collapsing) > summary > .codicon { transform: rotate(90deg); }
		.cleanSlate-browser-library-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
		@media (prefers-reduced-motion: reduce) {
			.cleanSlate-browser-bookmarks summary, .cleanSlate-browser-bookmarks summary > .codicon { transition: none; }
		}
		.cleanSlate-browser-bookmark-folder { padding-left: 10px; }
		.cleanSlate-browser-bookmark-row { display: flex; align-items: center; min-width: 0; border-radius: 7px; }
		.cleanSlate-browser-bookmark-row:hover { background: var(--cleanSlate-agent-manager-hover-bg); }
		.cleanSlate-browser-bookmark { display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1; height: 32px; padding: 0 6px; border: 0; background: transparent; color: var(--cleanSlate-agent-manager-text-soft); font: inherit; text-align: left; cursor: pointer; }
		.cleanSlate-browser-bookmark-remove { display: grid; place-items: center; width: 22px; height: 22px; flex: 0 0 auto; border: 0; border-radius: 5px; background: transparent; color: var(--cleanSlate-agent-manager-text-muted); cursor: pointer; opacity: 0; }
		.cleanSlate-browser-bookmark-row:hover .cleanSlate-browser-bookmark-remove, .cleanSlate-browser-bookmark-row:focus-within .cleanSlate-browser-bookmark-remove { opacity: 1; }
		.cleanSlate-browser-bookmarks p { margin: 8px 6px; font-size: 11px; line-height: 1.5; color: var(--cleanSlate-agent-manager-text-muted); }

		.cleanSlate-browser-return:hover,
		.cleanSlate-browser-new-tab:hover { background: var(--cleanSlate-agent-manager-hover-bg); color: var(--cleanSlate-agent-manager-text); }

		.cleanSlate-browser-pins {
			display: grid;
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: 6px;
			padding: 4px 2px 14px;
			border-bottom: 1px solid color-mix(in srgb, var(--cleanSlate-agent-manager-text) 8%, transparent);
		}

		.cleanSlate-browser-pin {
			display: flex;
			align-items: center;
			justify-content: center;
			gap: 8px;
			min-width: 0;
			width: 100%;
			height: 52px;
			padding: 8px 10px;
			border: 1px solid color-mix(in srgb, var(--cleanSlate-agent-manager-text) 7%, transparent);
			border-radius: 10px;
			background: color-mix(in srgb, var(--cleanSlate-agent-manager-text) 4%, transparent);
			color: var(--cleanSlate-agent-manager-text-soft);
			font: inherit;
			cursor: pointer;
		}

		.cleanSlate-browser-pin:hover { background: var(--cleanSlate-agent-manager-hover-bg); }
		.cleanSlate-browser-pin-wrap { position: relative; min-width: 0; }
		.cleanSlate-browser-unpin { position: absolute; top: -4px; right: -4px; display: grid; place-items: center; width: 18px; height: 18px; border: 1px solid var(--cleanSlate-agent-manager-border); border-radius: 50%; background: var(--cleanSlate-agent-manager-nav-bg); color: var(--cleanSlate-agent-manager-text-muted); opacity: 0; cursor: pointer; padding: 0; }
		.cleanSlate-browser-unpin .codicon { font-size: 11px; }
		.cleanSlate-browser-pin-wrap:hover .cleanSlate-browser-unpin,
		.cleanSlate-browser-pin-wrap:focus-within .cleanSlate-browser-unpin { opacity: 1; }
		.cleanSlate-browser-pin-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
		.cleanSlate-browser-pins-empty { grid-column: 1 / -1; display: flex; align-items: center; gap: 8px; min-height: 30px; padding: 0 8px; color: var(--cleanSlate-agent-manager-text-muted); font-size: 11px; }
		.cleanSlate-browser-tab-search { display: flex; align-items: center; gap: 8px; min-height: 30px; padding: 0 9px; border: 1px solid transparent; border-radius: 7px; color: var(--cleanSlate-agent-manager-text-muted); background: color-mix(in srgb, var(--cleanSlate-agent-manager-text) 3%, transparent); }
		.cleanSlate-browser-tab-search:focus-within { border-color: var(--vscode-focusBorder); }
		.cleanSlate-browser-tab-search .codicon { font-size: 13px; }
		.cleanSlate-browser-tab-search input { width: 100%; min-width: 0; height: 28px; padding: 0; outline: 0; border: 0; background: transparent; color: var(--cleanSlate-agent-manager-text); font: 12px var(--vscode-font-family); }
		.cleanSlate-browser-tabs-caption { display: flex; align-items: center; justify-content: space-between; padding: 10px 10px 4px; font-size: 11px; color: var(--cleanSlate-agent-manager-text-muted); }
		.cleanSlate-browser-tab-count { font-size: 10px; }
		.cleanSlate-browser-tabs-empty { padding: 12px 10px; color: var(--cleanSlate-agent-manager-text-muted); font-size: 12px; }
		.cleanSlate-browser-tabs { flex: 0 0 auto; min-height: 0; }
		.cleanSlate-browser-tab-row { display: flex; align-items: center; min-width: 0; height: 36px; margin-bottom: 3px; border-radius: 8px; color: var(--cleanSlate-agent-manager-text-soft); }
		.cleanSlate-browser-tab-row:hover { background: var(--cleanSlate-agent-manager-hover-bg); }
		.cleanSlate-browser-tab-row.active { background: color-mix(in srgb, var(--cleanSlate-agent-manager-text) 8%, transparent); color: var(--cleanSlate-agent-manager-text); }
		.cleanSlate-browser-tab-select { display: flex; align-items: center; gap: 10px; flex: 1; min-width: 0; height: 100%; padding: 0 10px; border: 0; background: transparent; color: inherit; font: inherit; cursor: pointer; text-align: left; }
		.cleanSlate-browser-tab-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
		.cleanSlate-browser-tab-icon { flex: 0 0 auto; font-size: 16px; }
		.cleanSlate-browser-tab-close { display: grid; place-items: center; flex: 0 0 auto; width: 24px; height: 24px; margin-right: 5px; border: 0; border-radius: 6px; background: transparent; color: inherit; cursor: pointer; opacity: 0; }
		.cleanSlate-browser-tab-row:hover .cleanSlate-browser-tab-close,
		.cleanSlate-browser-tab-row.active .cleanSlate-browser-tab-close,
		.cleanSlate-browser-tab-row:focus-within .cleanSlate-browser-tab-close { opacity: 1; }
		.cleanSlate-browser-tab-close:hover { background: var(--cleanSlate-agent-manager-hover-bg); }
		.cleanSlate-agent-manager-surface .cleanSlate-browser-sidebar button:focus-visible { outline: 1px solid var(--vscode-focusBorder) !important; outline-offset: -2px; }

		.cleanSlate-agent-manager-header-actions {
			flex: 0 0 auto;
			display: inline-flex;
			align-items: center;
			gap: 4px;
			-webkit-app-region: no-drag;
		}

		.cleanSlate-agent-manager-header-actions.browser-controls-hidden {
			visibility: hidden;
			pointer-events: none;
		}

		.cleanSlate-agent-manager-update {
			height: 28px;
			display: inline-flex;
			align-items: center;
			gap: 6px;
			padding: 0 9px;
			border: 1px solid color-mix(in srgb, var(--vscode-textLink-foreground) 35%, transparent);
			border-radius: 7px;
			background: color-mix(in srgb, var(--vscode-textLink-foreground) 10%, transparent);
			color: var(--vscode-textLink-foreground);
			font-family: var(--vscode-font-family);
			font-size: 12px;
			font-weight: 500;
			cursor: pointer;
			-webkit-app-region: no-drag;
		}

		.cleanSlate-agent-manager-update.hidden {
			display: none;
		}

		.cleanSlate-agent-manager-update:hover:not(:disabled) {
			background: color-mix(in srgb, var(--vscode-textLink-foreground) 17%, transparent);
		}

		.cleanSlate-agent-manager-update:disabled {
			opacity: .75;
			cursor: default;
		}

		.cleanSlate-agent-manager-update .codicon {
			font-size: 14px;
		}

		/* Quiet header controls: borderless muted-gray
		   text/icon buttons that only gain a soft background on hover. */
		.cleanSlate-agent-manager-pane-toggle {
			width: 30px;
			height: 30px;
			display: inline-flex;
			align-items: center;
			justify-content: center;
			border: none;
			border-radius: 7px;
			background: transparent;
			color: var(--cleanSlate-agent-manager-text-muted);
			cursor: pointer;
			padding: 0;
			transition: background-color 120ms ease, color 120ms ease;
			-webkit-app-region: no-drag;
		}

		.cleanSlate-agent-manager-pane-toggle .codicon {
			font-size: 16px;
		}

		/* Outline panel glyph when closed; swaps to the filled
		   layout-sidebar-right (0xebf4) while the pane is open. */
		.cleanSlate-agent-manager-pane-toggle.active .codicon-layout-sidebar-right-off::before {
			content: "\\ebf4";
		}

		.cleanSlate-agent-manager-pane-toggle:hover,
		.cleanSlate-agent-manager-pane-toggle.active {
			background: var(--cleanSlate-agent-manager-card-bg);
			color: var(--cleanSlate-agent-manager-text);
		}

		.cleanSlate-agent-manager-exit {
			height: 30px;
			display: inline-flex;
			align-items: center;
			gap: 4px;
			border: none;
			border-radius: 7px;
			background: transparent;
			color: var(--cleanSlate-agent-manager-text-muted);
			font-family: var(--vscode-font-family);
			font-size: 13px;
			cursor: pointer;
			padding: 0 9px;
			transition: background-color 120ms ease, color 120ms ease;
			-webkit-app-region: no-drag;
		}

		/* Bare ↗ — no diagonal-arrow codicon exists, so rotate arrow-right. */
		.cleanSlate-agent-manager-exit .codicon-arrow-right {
			font-size: 12px;
			transform: rotate(-45deg);
		}

		.cleanSlate-agent-manager-exit:hover {
			background: var(--cleanSlate-agent-manager-card-bg);
			color: var(--cleanSlate-agent-manager-text);
		}

			.cleanSlate-agent-manager-chat.cleanSlate-chat-view {
				--cleanSlate-agent-manager-content-width: 1080px;
				flex: 1 1 0;
				width: 100%;
				min-width: 0;
				min-height: 0;
				display: flex;
				flex-direction: column;
				align-items: center;
				position: relative;
			overflow: hidden;
			background: var(--cleanSlate-agent-manager-surface-bg);
		}

		.cleanSlate-agent-manager-startup-loading {
			position: absolute;
			inset: 0;
			z-index: 20;
			display: none;
			pointer-events: none;
			background: var(--cleanSlate-agent-manager-surface-bg);
		}

		.cleanSlate-agent-manager-startup-loading.visible {
			display: flex;
			align-items: center;
			justify-content: center;
			box-sizing: border-box;
		}

		.cleanSlate-agent-manager-loading-container {
			display: flex;
			flex-direction: column;
			align-items: center;
			justify-content: center;
			gap: 12px;
		}

		.cleanSlate-agent-manager-loading-dots {
			display: flex;
			align-items: center;
			gap: 6px;
		}

		.cleanSlate-agent-manager-loading-dot {
			width: 6px;
			height: 6px;
			border-radius: 50%;
			background-color: var(--vscode-foreground);
			opacity: 0.35;
			animation: cleanSlateDotPulse 1.4s infinite ease-in-out both;
		}

		.cleanSlate-agent-manager-loading-dot:nth-child(1) {
			animation-delay: -0.32s;
		}

		.cleanSlate-agent-manager-loading-dot:nth-child(2) {
			animation-delay: -0.16s;
		}

		@keyframes cleanSlateDotPulse {
			0%, 80%, 100% {
				transform: scale(0.85);
				opacity: 0.35;
			}
			40% {
				transform: scale(1.15);
				opacity: 1;
			}
		}

		.cleanSlate-agent-manager-loading-text {
			font-size: 11px;
			font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
			color: var(--vscode-descriptionForeground);
			letter-spacing: 0.2px;
		}

		/* --- Inline settings overlay --- */

			.cleanSlate-agent-manager-settings-overlay {
				position: absolute;
				inset: 0;
				z-index: 60;
				display: none;
				min-width: 0;
				min-height: 0;
				background: var(--cleanSlate-agent-manager-nav-bg);
				pointer-events: all;
				overflow: hidden;
			}

			.cleanSlate-agent-manager-settings-overlay.visible {
				display: block;
			}

		/* Tint the sidebar and titlebar once across the entire settings surface. */
		.cleanSlate-agent-manager-settings-overlay .cleanSlate-settings-sidebar {
			background: transparent;
		}

		/* Remove the app layers behind Settings so the sidebar reveals native material. */
		.settings-panel-open > .cleanSlate-agent-manager-nav,
		.settings-panel-open > .cleanSlate-agent-manager-main,
		.settings-panel-open > .cleanSlate-agent-manager-right-pane,
		.settings-panel-open > .cleanSlate-agent-manager-integrated-titlebar-nav,
		.settings-panel-open > .cleanSlate-agent-manager-integrated-titlebar-main,
		.settings-panel-open > .cleanSlate-agent-manager-resize-handle,
		.settings-panel-open > .cleanSlate-agent-manager-right-resize-handle,
		.settings-panel-open > .cleanSlate-agent-manager-startup-loading {
			visibility: hidden;
			pointer-events: none;
		}

		.cleanSlate-agent-manager-settings-overlay .cleanSlate-settings-content {
			margin: var(--cleanSlate-agent-workspace-titlebar-height, 6px) var(--cleanSlate-workspace-canvas-inset, 6px) var(--cleanSlate-workspace-canvas-inset, 6px) 0;
			border-radius: var(--cleanSlate-workspace-canvas-radius, 12px);
		}

			.cleanSlate-agent-manager-settings-save-status {
				position: absolute;
				top: 76px;
				right: 36px;
				z-index: 2;
			}

		.cleanSlate-settings-panel-header {
			flex: 0 0 auto;
			display: flex;
			align-items: center;
			gap: 12px;
			height: 48px;
			padding: 0 18px;
			border-bottom: 1px solid var(--vscode-editorGroup-border, var(--vscode-sideBar-border));
			background: var(--vscode-editor-background);
		}

		.cleanSlate-settings-panel-title {
			font-size: 14px;
			font-weight: 650;
			color: var(--vscode-foreground);
			flex: 1 1 auto;
		}

		.cleanSlate-settings-panel-close {
			width: 28px;
			height: 28px;
			display: flex;
			align-items: center;
			justify-content: center;
			border: 0;
			border-radius: 5px;
			background: transparent;
			color: var(--vscode-foreground);
			cursor: pointer;
			font-size: 14px;
			line-height: 1;
			opacity: 0.7;
			flex: 0 0 auto;
		}

		.cleanSlate-settings-panel-close:hover {
			background: var(--vscode-list-hoverBackground);
			opacity: 1;
		}

			.cleanSlate-settings-panel-shell {
				width: 100%;
				height: 100%;
				min-height: 0;
				min-width: 0;
				display: grid;
				grid-template-columns: var(--cleanSlate-agent-manager-nav-width, 320px) minmax(0, 1fr);
				overflow: hidden;
			}

			.cleanSlate-settings-sidebar {
				box-sizing: border-box;
				padding: 64px 12px 24px;
				background: var(--cleanSlate-agent-manager-nav-bg, var(--cleanSlate-sidebar-background, var(--vscode-sideBar-background)));
				border-right: 0;
				overflow-y: auto;
				scrollbar-color: var(--vscode-scrollbarSlider-background) transparent;
				scrollbar-width: thin;
			}

			.cleanSlate-settings-sidebar-header {
				display: flex;
				flex-direction: column;
				gap: 16px;
				margin: 0 0 22px;
			}

			.cleanSlate-settings-back {
				width: 100%;
				height: 34px;
				display: inline-flex;
				align-items: center;
				gap: 10px;
				box-sizing: border-box;
				padding: 0 10px;
				border: 0;
				border-radius: 6px;
				background: transparent;
				color: var(--vscode-descriptionForeground);
				font: inherit;
				font-size: 14px;
				cursor: pointer;
				text-align: left;
			}

			.cleanSlate-settings-back:hover {
				background: var(--vscode-list-hoverBackground);
				color: var(--vscode-foreground);
			}

		.cleanSlate-settings-nav {
			display: flex;
			flex-direction: column;
			gap: 4px;
		}

		.cleanSlate-settings-nav-item {
			width: 100%;
			height: 34px;
			display: flex;
			align-items: center;
			gap: 10px;
			padding: 0 10px;
			border: 0;
			border-radius: var(--cleanSlate-agent-manager-row-radius, 7px);
			background: transparent;
			color: var(--vscode-descriptionForeground);
			text-align: left;
			font: inherit;
			cursor: pointer;
			transition: background-color 120ms ease, color 120ms ease;
		}

		.cleanSlate-settings-nav-item:hover {
			background: var(--vscode-list-hoverBackground, color-mix(in srgb, var(--vscode-editor-foreground) 8%, transparent));
			color: var(--vscode-foreground);
		}

		.cleanSlate-settings-nav-item.active {
			background: var(--cleanSlate-agent-manager-active-bg, var(--vscode-list-inactiveSelectionBackground, color-mix(in srgb, var(--vscode-foreground) 10%, transparent)));
			color: var(--vscode-foreground);
		}

		.cleanSlate-settings-nav-item:focus-visible,
		.cleanSlate-settings-back:focus-visible {
			outline: 1px solid var(--vscode-focusBorder) !important;
			outline-offset: -1px;
		}

		@media (prefers-reduced-motion: reduce) {
			.cleanSlate-settings-nav-item { transition: none; }
		}

			.cleanSlate-settings-content {
				box-sizing: border-box;
				min-width: 0;
				min-height: 0;
				overflow-y: auto;
				overflow-x: hidden;
				padding: 56px 48px 160px;
				background: var(--cleanSlate-agent-manager-panel-bg, var(--vscode-editor-background));
				scroll-behavior: smooth;
				scrollbar-color: var(--vscode-scrollbarSlider-background) transparent;
				scrollbar-width: thin;
			}

		.cleanSlate-settings-sidebar::-webkit-scrollbar,
		.cleanSlate-settings-content::-webkit-scrollbar {
			width: 10px;
		}

		.cleanSlate-settings-sidebar::-webkit-scrollbar-track,
		.cleanSlate-settings-content::-webkit-scrollbar-track {
			background: transparent;
		}

		.cleanSlate-settings-sidebar::-webkit-scrollbar-thumb,
		.cleanSlate-settings-content::-webkit-scrollbar-thumb {
			background: var(--vscode-scrollbarSlider-background, rgba(121, 121, 121, 0.4));
			border: 3px solid transparent;
			border-radius: 999px;
			background-clip: content-box;
		}

		.cleanSlate-settings-sidebar::-webkit-scrollbar-thumb:hover,
		.cleanSlate-settings-content::-webkit-scrollbar-thumb:hover {
			background: var(--vscode-scrollbarSlider-hoverBackground, rgba(100, 100, 100, 0.55));
			background-clip: content-box;
		}

		.cleanSlate-settings-save-status {
			font-size: 12px;
			color: var(--vscode-descriptionForeground);
			white-space: nowrap;
		}

		.cleanSlate-settings-save-status.saved {
			color: var(--vscode-testing-iconPassed, #35a56a);
		}

			.cleanSlate-settings-page-section {
				width: 100%;
				max-width: 900px;
				margin: 0 auto 36px;
				scroll-margin-top: 24px;
			}

		.cleanSlate-settings-page-section-title {
			margin: 0 0 14px;
			font-size: 17px;
			line-height: 21px;
			font-weight: 500;
			color: var(--vscode-foreground);
		}

		.cleanSlate-settings-section {
			margin: 0 0 22px;
		}

		.cleanSlate-settings-section-header {
			display: flex;
			align-items: flex-start;
			margin: 0 0 9px;
			color: var(--vscode-descriptionForeground);
		}

		.cleanSlate-settings-section-header h2 {
			margin: 0;
			font-size: 12px;
			line-height: 16px;
			font-weight: 400;
			color: var(--vscode-descriptionForeground);
		}

			.cleanSlate-settings-group {
				min-width: 0;
				background: var(--cs-surface, var(--vscode-input-background));
				border-radius: 12px;
				overflow: visible;
			}

			.cleanSlate-settings-row {
				position: relative;
				display: grid;
				grid-template-columns: minmax(0, 1fr) minmax(160px, 320px);
				align-items: center;
				gap: 20px;
				box-sizing: border-box;
				padding: 12px 14px;
		}

		.cleanSlate-settings-row + .cleanSlate-settings-row::before {
			content: "";
			position: absolute;
			top: 0;
			left: 12px;
			right: 12px;
			height: 1px;
			background: color-mix(in srgb, var(--vscode-foreground) 8%, transparent);
		}

			.cleanSlate-settings-label {
				font-size: 13px;
				line-height: 18px;
				font-weight: 400;
				color: var(--vscode-foreground);
				overflow-wrap: anywhere;
			}

		.cleanSlate-settings-description {
			margin-top: 1px;
			font-size: 13px;
			line-height: 18px;
			font-weight: 400;
			color: var(--vscode-descriptionForeground);
		}

			.cleanSlate-settings-value {
				width: 100%;
				min-width: 0;
				display: flex;
				justify-content: flex-end;
			}

		.cleanSlate-settings-control {
			box-sizing: border-box;
			width: 100%;
			min-width: 0;
			height: 28px;
			padding: 4px 9px;
			background: var(--vscode-input-background);
			color: var(--vscode-input-foreground);
			border: 1px solid var(--vscode-input-border, transparent);
			border-radius: 8px;
			font-size: 12px;
			font-family: var(--vscode-font-family);
			outline: none;
		}

		.cleanSlate-settings-control:focus {
			border-color: var(--vscode-focusBorder);
		}

			.cleanSlate-settings-control:disabled {
				opacity: 0.68;
				cursor: default;
			}

			.cleanSlate-settings-toggle {
				width: 40px;
				height: 22px;
				flex: 0 0 40px;
				display: inline-flex;
				align-items: center;
				justify-content: flex-start;
				box-sizing: border-box;
				border: 1px solid color-mix(in srgb, var(--vscode-editor-foreground) 12%, transparent);
				border-radius: 999px;
				background: color-mix(in srgb, var(--vscode-editor-foreground) 16%, transparent);
				cursor: pointer;
				padding: 2px;
			}

			.cleanSlate-settings-toggle:disabled {
				opacity: 0.75;
				cursor: default;
			}

			.cleanSlate-settings-toggle[aria-checked="true"] {
				background: var(--vscode-testing-iconPassed, #35a56a);
			}

			.cleanSlate-settings-toggle-knob {
				display: block;
				width: 16px;
				height: 16px;
				border-radius: 50%;
				background: var(--vscode-editor-foreground);
				transform: translateX(0);
				transition: transform 0.12s ease;
			}

			.cleanSlate-settings-toggle[aria-checked="true"] .cleanSlate-settings-toggle-knob {
				transform: translateX(18px);
			}


			.cleanSlate-agent-manager-startup-shell {
			width: 100%;
			height: 100%;
			display: grid;
			grid-template-rows: auto minmax(0, 1fr) auto;
			gap: 16px;
		}

		.cleanSlate-agent-manager-startup-header,
		.cleanSlate-agent-manager-startup-footer {
			display: flex;
			align-items: center;
			gap: 12px;
		}

		.cleanSlate-agent-manager-startup-header {
			justify-content: space-between;
			padding: 10px 10px 0;
		}

		.cleanSlate-agent-manager-startup-main {
			min-height: 0;
			display: grid;
			grid-template-columns: minmax(220px, 320px) minmax(0, 1fr);
			gap: 18px;
			padding: 0 10px;
		}

		.cleanSlate-agent-manager-startup-footer {
			justify-content: space-between;
			padding: 0 10px 8px;
		}

		.cleanSlate-agent-manager-skeleton-line,
		.cleanSlate-agent-manager-skeleton-avatar,
		.cleanSlate-agent-manager-skeleton-pill {
			position: relative;
			overflow: hidden;
			background: color-mix(in srgb, var(--cleanSlate-agent-manager-card-hover-bg) 72%, transparent);
		}

		.cleanSlate-agent-manager-skeleton-line::after,
		.cleanSlate-agent-manager-skeleton-avatar::after,
		.cleanSlate-agent-manager-skeleton-pill::after {
			content: '';
			position: absolute;
			inset: 0;
			background: linear-gradient(90deg, transparent 0%, color-mix(in srgb, var(--vscode-foreground) 14%, transparent) 50%, transparent 100%);
			transform: translateX(-100%);
			animation: cleanSlateAgentManagerShimmer 1.45s ease-in-out infinite;
		}

		.cleanSlate-agent-manager-skeleton-line {
			--skeleton-width: 100%;
			width: var(--skeleton-width);
			height: 12px;
			border-radius: 999px;
		}

		.cleanSlate-agent-manager-skeleton-title {
			height: 14px;
		}

		.cleanSlate-agent-manager-skeleton-avatar {
			width: 18px;
			height: 18px;
			border-radius: 6px;
			flex: 0 0 auto;
		}

		.cleanSlate-agent-manager-skeleton-pill {
			width: 78px;
			height: 10px;
			border-radius: 999px;
			flex: 0 0 auto;
		}

		.cleanSlate-agent-manager-startup-nav,
		.cleanSlate-agent-manager-startup-content {
			display: grid;
			gap: 10px;
			align-content: start;
			min-width: 0;
			padding: 16px;
			border-radius: 20px;
			background: color-mix(in srgb, var(--cleanSlate-agent-manager-card-bg) 68%, transparent);
			border: 1px solid color-mix(in srgb, var(--cleanSlate-agent-manager-border) 72%, transparent);
		}

		.cleanSlate-agent-manager-startup-nav {
			grid-auto-rows: 12px;
		}

		.cleanSlate-agent-manager-startup-content {
			grid-auto-rows: 12px;
		}

		.cleanSlate-agent-manager-startup-preview {
			display: grid;
			gap: 10px;
			margin-top: 12px;
			padding: 14px;
			border-radius: 18px;
			background: color-mix(in srgb, var(--cleanSlate-agent-manager-card-hover-bg) 54%, transparent);
		}

		.cleanSlate-agent-manager-surface.is-startup-loading > :not(.cleanSlate-agent-manager-startup-loading) {
			opacity: 0;
		}

		.cleanSlate-agent-manager-surface.is-startup-loading .cleanSlate-agent-manager-nav {
			pointer-events: none;
			filter: saturate(0.8) brightness(0.9);
		}

		.cleanSlate-agent-manager-surface.is-startup-loading .cleanSlate-agent-manager-chat.cleanSlate-chat-view {
			filter: saturate(0.85) brightness(0.92);
		}

		.cleanSlate-agent-manager-surface.right-pane-visible .cleanSlate-agent-manager-chat.cleanSlate-chat-view {
			--cleanSlate-agent-manager-content-width: 720px;
		}

		.cleanSlate-agent-manager-transcript .cleanSlate-chat-messages {
			width: 100% !important;
			max-width: none !important;
			margin-left: 0 !important;
			margin-right: 0 !important;
			padding: 28px 40px 26px;
			gap: 18px;
			align-items: center !important;
			overscroll-behavior: contain;
			scrollbar-gutter: stable;
			scrollbar-width: thin;
			scrollbar-color: var(--vscode-scrollbarSlider-background) transparent;
		}

		.cleanSlate-agent-manager-transcript .cleanSlate-chat-messages > *,
		.cleanSlate-agent-manager-transcript .cleanSlate-chat-message-row,
		.cleanSlate-agent-manager-transcript .cleanSlate-turn-container {
			width: 100% !important;
			max-width: 760px !important;
			margin-left: auto !important;
			margin-right: auto !important;
			align-self: center !important;
			box-sizing: border-box;
		}

		.cleanSlate-agent-manager-transcript .cleanSlate-chat-message.user {
			border-radius: 14px;
			background: var(--cleanSlate-agent-manager-card-bg);
			border: 1px solid var(--cleanSlate-agent-manager-border) !important;
		}

		.cleanSlate-agent-manager-transcript .cleanSlate-chat-message.cleanSlate {
			font-size: 15px;
			line-height: 1.55;
		}

		/* Desktop-app type scale: the standalone surface reads
		   at 15px, not the IDE's 13px. The block-level 13px in
		   cleanSlateChatStyles outweighs the inherited size above, so restate it
		   on the text blocks. Reasoning bodies keep their own smaller size. */
		.cleanSlate-agent-manager-transcript .cleanSlate-assistant-text-block,
		.cleanSlate-agent-manager-transcript .cleanSlate-timeline-block.type-summary {
			font-size: 15px;
			line-height: 1.6;
		}

		.cleanSlate-agent-manager-transcript .cleanSlate-chat-message.user {
			font-size: 14px;
			line-height: 1.5;
		}

		.cleanSlate-agent-manager-transcript {
			flex: 1 1 auto;
			width: min(calc(100% - 80px), var(--cleanSlate-agent-manager-content-width));
			max-width: var(--cleanSlate-agent-manager-content-width);
			min-width: 0;
			min-height: 0;
			display: flex;
			flex-direction: column;
			overflow: hidden;
		}

		.cleanSlate-agent-manager-transcript .cleanSlate-chat-messages {
			min-height: 0;
			flex: 1 1 auto;
			overflow-x: hidden;
			overflow-y: auto;
			box-sizing: border-box;
		}

		.cleanSlate-agent-manager-transcript .cleanSlate-chat-messages::-webkit-scrollbar-track {
			background: transparent;
		}

		.cleanSlate-agent-manager-bottom {
			position: relative;
			flex: 0 0 auto;
			width: min(calc(100% - 80px), var(--cleanSlate-agent-manager-content-width));
			max-width: var(--cleanSlate-agent-manager-content-width);
			z-index: 2;
			display: flex;
			flex-direction: column;
			overflow: visible;
			background: var(--cleanSlate-agent-manager-surface-bg);
		}

		/* Keep the new-chat controls together in the middle until a message appears. */
		.cleanSlate-agent-manager-main > .cleanSlate-agent-manager-chat:has(> .cleanSlate-agent-manager-transcript .cleanSlate-chat-messages:empty) {
			justify-content: safe center;
			padding-block: 24px;
			box-sizing: border-box;
			overflow-y: auto;
		}

		.cleanSlate-agent-manager-main > .cleanSlate-agent-manager-chat:has(> .cleanSlate-agent-manager-transcript .cleanSlate-chat-messages:empty) > .cleanSlate-agent-manager-transcript {
			display: none;
		}

			.cleanSlate-agent-manager-bottom .cleanSlate-chat-input-container {
				flex: 0 0 auto;
				width: 100%;
				position: relative;
				z-index: 1;
				display: flex;
				flex-direction: column;
				align-items: stretch;
				box-sizing: border-box;
				padding: 0 40px 18px;
				background: transparent;
			}

		.cleanSlate-agent-manager-bottom .cleanSlate-workspace-label {
			margin-top: 0;
			margin-bottom: 6px;
		}

		.cleanSlate-agent-manager-bottom .cleanSlate-input-box {
			border-radius: 18px;
			border: 1px solid var(--cleanSlate-agent-manager-border) !important;
			background: var(--vscode-input-background) !important;
			box-shadow: 0 18px 60px var(--cleanSlate-agent-manager-shadow) !important;
			padding: 8px 14px;
			transition: border-color 120ms ease, box-shadow 120ms ease, background-color 120ms ease;
		}

		.cleanSlate-agent-manager-bottom .cleanSlate-input-box:focus-within {
			border-color: var(--vscode-focusBorder) !important;
			box-shadow: 0 20px 64px var(--cleanSlate-agent-manager-shadow) !important;
		}

		.cleanSlate-agent-manager-bottom .cleanSlate-chat-input {
			white-space: pre-wrap !important;
			overflow-x: hidden !important;
			overflow-y: auto !important;
			overscroll-behavior: contain;
			max-height: 150px;
			scrollbar-width: none;
		}

		.cleanSlate-agent-manager-progress {
			display: none;
			width: 100%;
			max-width: var(--cleanSlate-agent-manager-content-width);
			margin: 0 auto;
			padding: 0 6px 6px;
			box-sizing: border-box;
			flex-wrap: wrap;
			gap: 6px;
		}

		.cleanSlate-agent-manager-progress.visible {
			display: flex;
		}

		.cleanSlate-agent-manager-progress-item {
			min-width: 0;
			max-width: 100%;
			display: inline-flex;
			align-items: center;
			gap: 6px;
			padding: 4px 8px;
			border-radius: 6px;
			background: var(--vscode-list-hoverBackground);
			color: var(--vscode-descriptionForeground);
			font-size: 12px;
			line-height: 1.35;
		}

		.cleanSlate-agent-manager-progress-item.active {
			color: var(--vscode-foreground);
		}

		.cleanSlate-agent-manager-progress-item span:last-child {
			min-width: 0;
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}

		@keyframes cleanSlateAgentManagerShimmer {
			0% {
				transform: translateX(-100%);
			}
			100% {
				transform: translateX(100%);
			}
		}

		@media (prefers-reduced-motion: reduce) {
			.cleanSlate-agent-manager-skeleton-line::after,
			.cleanSlate-agent-manager-skeleton-avatar::after,
			.cleanSlate-agent-manager-skeleton-pill::after {
				animation: none;
			}
		}

		.cleanSlate-agent-manager-surface.is-indexing .cleanSlate-agent-manager-title::after {
			content: '  Indexing...';
			color: var(--vscode-descriptionForeground);
			font-weight: 400;
		}

		.cleanSlate-agent-manager-workspace-picker {
			position: absolute;
			z-index: 1000001;
			max-height: min(360px, calc(100% - 16px));
			display: flex;
			flex-direction: column;
			gap: 6px;
			padding: 8px;
			box-sizing: border-box;
			border: 1px solid var(--vscode-widget-border);
			border-radius: 8px;
			background: var(--vscode-dropdown-background);
			color: var(--vscode-dropdown-foreground);
			box-shadow: 0 8px 24px var(--vscode-widget-shadow);
			font-family: var(--vscode-font-family);
		}

		.cleanSlate-agent-manager-workspace-picker-search {
			height: 30px;
			display: flex;
			align-items: center;
			gap: 7px;
			padding: 0 8px;
			box-sizing: border-box;
			border-radius: 6px;
			background: var(--vscode-input-background);
			color: var(--vscode-input-foreground);
		}

		.cleanSlate-agent-manager-workspace-picker-search input {
			flex: 1 1 auto;
			min-width: 0;
			border: 0;
			outline: 0;
			background: transparent;
			color: var(--vscode-input-foreground);
			font-family: var(--vscode-font-family);
			font-size: 13px;
		}

		.cleanSlate-agent-manager-workspace-picker-list {
			min-height: 0;
			overflow: auto;
		}

		.cleanSlate-agent-manager-workspace-picker-item {
			width: 100%;
			min-width: 0;
			min-height: 34px;
			display: grid;
			grid-template-columns: 18px minmax(0, 1fr) 18px;
			align-items: center;
			gap: 8px;
			padding: 7px 8px;
			box-sizing: border-box;
			border: 0;
			border-radius: 6px;
			background: transparent;
			color: inherit;
			font-family: var(--vscode-font-family);
			text-align: left;
			cursor: pointer;
		}

		.cleanSlate-agent-manager-workspace-picker-item:hover,
		.cleanSlate-agent-manager-workspace-picker-item.active {
			background: var(--vscode-list-hoverBackground);
		}

		.cleanSlate-agent-manager-workspace-picker-actions {
			border-top: 1px solid var(--vscode-widget-border);
			padding-top: 6px;
		}

		.cleanSlate-agent-manager-workspace-picker-action {
			width: 100%;
			min-height: 34px;
			display: grid;
			grid-template-columns: 18px minmax(0, 1fr) 18px;
			align-items: center;
			gap: 8px;
			padding: 7px 8px;
			box-sizing: border-box;
			border: 0;
			border-radius: 6px;
			background: transparent;
			color: inherit;
			font-family: var(--vscode-font-family);
			text-align: left;
			cursor: pointer;
		}

		.cleanSlate-agent-manager-workspace-picker-action:hover {
			background: var(--vscode-list-hoverBackground);
		}

		.workspace-picker-icon,
		.workspace-picker-check {
			color: var(--vscode-icon-foreground);
			font-size: 13px;
		}

		.workspace-picker-copy {
			min-width: 0;
			display: flex;
			flex-direction: column;
			gap: 1px;
		}

		.workspace-picker-title,
		.workspace-picker-description {
			min-width: 0;
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}

		.workspace-picker-title {
			font-size: 13px;
			line-height: 1.25;
			color: var(--vscode-dropdown-foreground);
		}

		.workspace-picker-description,
		.cleanSlate-agent-manager-workspace-picker-empty {
			font-size: 11px;
			color: var(--vscode-descriptionForeground);
		}

		.cleanSlate-agent-manager-workspace-picker-empty {
			padding: 8px;
		}

		.cleanSlate-agent-manager-agent-carousel {
			position: absolute;
			left: 50%;
			bottom: calc(100% + 24px);
			transform: translateX(-50%);
			z-index: 1000001;
			width: 216px;
			display: grid;
			justify-items: center;
			padding: 0;
			box-sizing: border-box;
			border: 0;
			background: transparent;
			color: var(--vscode-dropdown-foreground);
			font-family: var(--vscode-font-family);
		}

		.agent-carousel-hint {
			margin-bottom: 5px;
			color: var(--vscode-descriptionForeground);
			font-size: 11px;
			font-style: italic;
		}

		.agent-carousel-viewport {
			width: 200px;
			height: 64px;
			display: flex;
			gap: 20px;
			padding: 6px 74px;
			box-sizing: border-box;
			overflow-x: auto;
			overscroll-behavior-x: contain;
			scroll-padding-inline: 74px;
			scroll-snap-type: x mandatory;
			scrollbar-width: none;
			touch-action: pan-x;
		}

		.agent-carousel-viewport::-webkit-scrollbar { display: none; }

		.agent-carousel-item {
			width: 52px;
			height: 52px;
			flex: 0 0 52px;
			display: grid;
			place-items: center;
			padding: 0;
			border: 0;
			border-radius: 50%;
			background: transparent;
			color: var(--vscode-foreground);
			scroll-snap-align: center;
			scroll-snap-stop: always;
			opacity: .55;
			transform: scale(.88);
			transition: opacity 140ms ease, transform 140ms ease, filter 140ms ease;
			cursor: pointer;
		}

		.agent-carousel-item[aria-selected='true'] {
			opacity: 1;
			transform: scale(1);
			filter: drop-shadow(0 8px 13px var(--vscode-widget-shadow));
		}

		.agent-carousel-item:disabled {
			opacity: .22;
			cursor: not-allowed;
		}

		.agent-carousel-item:focus-visible {
			outline: 1px solid var(--vscode-focusBorder);
			outline-offset: 2px;
		}

		.agent-carousel-mark {
			width: 48px;
			height: 48px;
			display: grid;
			place-items: center;
			box-sizing: border-box;
			border-radius: 50%;
			background: var(--vscode-editor-background);
		}

		.agent-carousel-mark img {
			width: 48px;
			height: 48px;
			border-radius: 50%;
			object-fit: cover;
		}

		.agent-carousel-mark.agent-mark-monochrome {
			width: 36px;
			height: 36px;
			border-radius: 0;
			background: var(--vscode-foreground);
			mask-repeat: no-repeat;
			mask-position: center;
			mask-size: contain;
			-webkit-mask-repeat: no-repeat;
			-webkit-mask-position: center;
			-webkit-mask-size: contain;
		}

		.agent-carousel-mark.agent-mark-image {
			border-radius: 11px;
			overflow: hidden;
		}

		.agent-carousel-name {
			height: 16px;
			margin-top: 2px;
			color: var(--vscode-descriptionForeground);
			font-size: 11px;
			font-weight: 600;
			line-height: 16px;
		}

		@keyframes cleanSlateAgentManagerSurfaceEnter {
			from {
				opacity: 0;
				transform: translateY(5px);
			}
			to {
				opacity: 1;
				transform: translateY(0);
			}
		}

		@keyframes cleanSlateAgentManagerPulse {
			0% {
				opacity: 0.42;
				transform: scale(0.9);
			}
			50% {
				opacity: 1;
				transform: scale(1);
			}
			100% {
				opacity: 0.42;
				transform: scale(0.9);
			}
		}

		.cleanSlate-agent-manager-progress-item.active::before {
			content: '';
			width: 6px;
			height: 6px;
			border-radius: 50%;
			background: var(--vscode-focusBorder);
			flex: 0 0 auto;
		}

		@keyframes cleanSlateThreadSidebarEnter {
			from {
				opacity: 0;
				transform: translateX(-18px);
			}
			to {
				opacity: 1;
				transform: translateX(0);
			}
		}

		@keyframes cleanSlateAgentManagerFadeIn {
			from { opacity: 0; }
			to { opacity: 1; }
		}

		@media (prefers-reduced-motion: no-preference) {
			.returning-to-thread:not(.browser-mode) .cleanSlate-agent-manager-nav {
				animation: cleanSlateThreadSidebarEnter 280ms var(--cleanSlate-agent-manager-ease) backwards;
			}

			.cleanSlate-agent-manager-main > .cleanSlate-agent-manager-chat:not([hidden]) {
				animation: cleanSlateAgentManagerSurfaceEnter 240ms var(--cleanSlate-agent-manager-ease) both;
			}

			.browser-mode .cleanSlate-browser-sidebar,
			.cleanSlate-workspace-browser:not([hidden]) > .cleanSlate-workspace-browser-toolbar {
				animation: cleanSlateAgentManagerSurfaceEnter 200ms var(--cleanSlate-agent-manager-ease) both;
			}

			.cleanSlate-agent-manager-surface {
				/* Fixed-position pickers use viewport coordinates while the surface opens. */
				animation: cleanSlateAgentManagerFadeIn 180ms var(--cleanSlate-agent-manager-ease);
			}

			.cleanSlate-agent-manager-nav,
			.cleanSlate-agent-manager-right-pane {
				transition:
					opacity 180ms var(--cleanSlate-agent-manager-ease),
					transform 180ms var(--cleanSlate-agent-manager-ease),
					visibility 180ms step-end,
					border-color 180ms var(--cleanSlate-agent-manager-ease);
			}

			.cleanSlate-agent-manager-surface.right-pane-visible .cleanSlate-agent-manager-right-pane,
			.cleanSlate-agent-manager-surface:not(.nav-collapsed) .cleanSlate-agent-manager-nav {
				transition:
					opacity 180ms var(--cleanSlate-agent-manager-ease),
					transform 180ms var(--cleanSlate-agent-manager-ease),
					visibility 0ms step-start,
					border-color 180ms var(--cleanSlate-agent-manager-ease);
			}

			.cleanSlate-agent-manager-progress-item.active::before {
				animation: cleanSlateAgentManagerPulse 1.2s var(--cleanSlate-agent-manager-ease) infinite;
			}
		}

		@media (prefers-reduced-motion: reduce) {
			.cleanSlate-browser-start,
			.cleanSlate-browser-chrome-reveal::after,
			.cleanSlate-agent-manager-integrated-titlebar-nav,
			.cleanSlate-agent-manager-integrated-titlebar-main,
			.cleanSlate-browser-sidebar .codicon-modifier-spin,
			.cleanSlate-agent-manager-surface,
			.cleanSlate-agent-manager-nav,
			.cleanSlate-agent-manager-right-pane,
			.cleanSlate-agent-manager-pane-toggle,
			.cleanSlate-agent-manager-right-tab,
			.cleanSlate-agent-manager-exit,
			.cleanSlate-agent-manager-search,
			.cleanSlate-agent-manager-bottom .cleanSlate-input-box {
				transition: none !important;
				animation: none !important;
			}
		}

		@media (max-width: 1100px) {
			.cleanSlate-agent-manager-surface,
			.cleanSlate-agent-manager-surface.right-pane-visible {
				grid-template-columns: var(--cleanSlate-agent-manager-nav-width) minmax(0, 1fr);
			}

			.cleanSlate-agent-manager-surface.nav-collapsed,
			.cleanSlate-agent-manager-surface.nav-collapsed.right-pane-visible {
				grid-template-columns: 0 minmax(0, 1fr);
			}

			.cleanSlate-agent-manager-right-pane,
			.cleanSlate-agent-manager-right-resize-handle {
				display: none !important;
			}
		}

		@media (max-width: 760px) {
			.cleanSlate-agent-manager-surface.integrated-titlebar {
				--cleanSlate-agent-manager-titlebar-content-left: var(--cleanSlate-agent-manager-compact-titlebar-left);
			}

			.cleanSlate-agent-manager-integrated-titlebar-nav {
				width: var(--cleanSlate-agent-manager-compact-titlebar-left);
			}

			.cleanSlate-agent-manager-integrated-titlebar-nav > .cleanSlate-agent-manager-history-nav {
				right: auto;
				left: 116px;
			}

			.cleanSlate-agent-manager-surface,
			.cleanSlate-agent-manager-surface.right-pane-visible,
			.cleanSlate-agent-manager-surface.nav-collapsed,
			.cleanSlate-agent-manager-surface.nav-collapsed.right-pane-visible {
				grid-template-columns: 1fr;
			}

			.cleanSlate-agent-manager-nav {
				display: none;
			}

			.cleanSlate-agent-manager-main {
				grid-column: 1;
			}

			.cleanSlate-agent-manager-resize-handle {
				display: none;
			}

			.cleanSlate-agent-manager-header {
				padding: 0 12px 0 16px;
			}

			.cleanSlate-agent-manager-transcript .cleanSlate-chat-messages {
				padding: 28px 16px 32px;
			}

			.cleanSlate-agent-manager-bottom .cleanSlate-chat-input-container {
				padding: 0 16px 16px;
			}
		}

		${CLEANSLATE_THEME_STYLES}
	`);
});
