/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as dom from '../../../../../../../base/browser/dom.js';
import { isFastModeControl } from '../../renderers/cleanSlateModeSelectorRenderer.js';
import { renderApprovalIcon, isFullAccessMode } from '../../renderers/cleanSlateApprovalIcons.js';
import { asCSSUrl } from '../../../../../../../base/browser/cssValue.js';
import { FileAccess } from '../../../../../../../base/common/network.js';
import type { ICleanSlateBrowserAnnotation } from '../../../core/cleanSlateBrowserAutomationService.js';
import { policy } from '../../runtime/cleanSlateChatController.js';
import { SLASH_COMMANDS } from '@cleanslate/sdk/composer/commands/slashCommands.js';
import type { CleanSlateEditMode } from '@cleanslate/sdk/protocol/cleanSlateAI.js';
import { formatCleanSlateEditMode, getCleanSlateEditModeDescription } from '@cleanslate/sdk/protocol/cleanSlateAI.js';
import type { ICleanSlateEditorSelectionReference } from '../../providers/cleanSlateChatComposerProvider.js';
import { setCleanSlateProviderLogo } from '../../providers/cleanSlateProviderLogos.js';
import type { AIProvider } from '../../../../../../services/cleanSlate/common/core/cleanSlateAI.js';
import type { ICleanSlateMessageQueueState } from '../../providers/cleanSlateMessageQueue.js';
import { CleanSlateMessageQueueView, type ICleanSlateMessageQueueHandlers } from './cleanSlateMessageQueueView.js';
import { formatCleanSlateSelectionReferenceLabel } from '../../viewModel/cleanSlateChatViewHelpers.js';

export interface ICleanSlateContextWindowUsage {
	readonly usedTokens: number;
	readonly maxTokens: number;
	readonly percent: number;
	readonly isGenerating: boolean;
}

export interface ICleanSlateComposerViewOptions {
	/** Uses the same composer controls in a space-efficient secondary pane. */
	readonly compact?: boolean;
	readonly workspaceName?: string;
	readonly onWorkspaceSelector?: (anchor: HTMLElement) => void;
	/** Optional larger surface that should accept dropped image files. */
	readonly imageDropTarget?: HTMLElement;
	readonly mountPanels: (inputBox: HTMLElement) => void;
	readonly onSubmit: () => void;
	readonly onStop?: () => void;
	readonly queue?: ICleanSlateMessageQueueHandlers;
	readonly onImageAdded: (imageDataUrl: string) => void;
	readonly onImageRemoved: (index: number) => void;
	readonly onInteractionModeChange?: (mode: 'agent' | 'chat') => Promise<void>;
	readonly onReasoningSelector: (anchor: HTMLElement) => void;
	readonly onPlanModeCommand: () => void;
	readonly onPlanModeDisabled: () => void;
	/** Opens the edit-approval mode picker anchored to the given element. */
	readonly onEditModeSelector?: (anchor: HTMLElement) => void;
	readonly onModelSelector: (anchor: HTMLElement) => void;
	readonly onAgentSelector?: (anchor: HTMLElement) => void;
	readonly onDeleteAnnotations: (annotations: readonly ICleanSlateBrowserAnnotation[]) => void;
	readonly onRemoveSelectionReference: (index: number) => void;
	readonly onDidInputChange?: () => void;
	readonly onEscape?: () => boolean;
	readonly onKeyDown?: (event: KeyboardEvent) => boolean;
}

interface ICleanSlateSlashCommandItem {
	readonly id: string;
	readonly label: string;
	readonly description: string;
	readonly icon: string;
	readonly kind: 'insert' | 'plan';
}

export class CleanSlateComposerView {
	private static readonly CommandPopupGap = 10;
	private static readonly CommandPopupMinHeight = 96;
	private static readonly CommandPopupMaxHeight = 520;
	private static readonly InputMaxHeight = 240;
	private static nextInteractionModeGroupId = 0;

	private readonly inputContainer: HTMLElement;
	private readonly inputBox: HTMLElement;
	private readonly commandPopup: HTMLElement;
	private readonly imagePreviewContainer: HTMLElement;
	private readonly selectionRefsContainer: HTMLElement;
	private readonly annotationRefsContainer: HTMLElement;
	private readonly inputElement: HTMLTextAreaElement;
	private sendButton!: HTMLButtonElement;
	private queueButton!: HTMLButtonElement;
	private readonly queueView: CleanSlateMessageQueueView | undefined;
	private interactionModePicker!: HTMLElement;
	private interactionModeButton!: HTMLButtonElement;
	private interactionModeLabel!: HTMLElement;
	private interactionModeIcon!: HTMLElement;
	private interactionModeMenu!: HTMLElement;
	private interactionModeError!: HTMLElement;
	private isSavingInteractionMode = false;
	private interactionMode: 'agent' | 'chat' = 'agent';
	private isGenerating = false;
	private reasoningDropdown!: HTMLElement;
	private planModeChip!: HTMLElement;
	private editModeChip!: HTMLElement;
	private editModeChipLabel!: HTMLElement;
	private modelDropdown!: HTMLElement;
	private agentDropdown: HTMLButtonElement | undefined;
	private externalControls: HTMLElement | undefined;

	setExternalControls(controls: readonly { configId: string; name: string; category?: string; current: string; options: readonly { value: string; name: string; kind?: string }[] }[], onOpen: (anchor: HTMLElement, configId: string) => void): void {
		this.externalControls?.remove();
		this.externalControls = undefined;
		const hasReasoning = controls.some(control => control.category === 'thought_level' && control.options.length > 0);
		const available = controls.filter(control => (control.category === 'thought_level' || control.category === 'mode' || (!hasReasoning && isFastModeControl(control))) && control.options.length > 0);
		if (!available.length) { return; }
		const host = this.externalControls = dom.$('span.cleanSlate-external-controls');
		host.style.cssText = 'display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap';
		this.modelDropdown.after(host);
		for (const control of available) {
			const button = control.category === 'thought_level' ? this.reasoningDropdown : control.category === 'mode' ? this.editModeChip : dom.append(host, dom.$('button.cleanSlate-dropdown'));
			button.style.display = '';
			button.title = control.name;
			if (isFastModeControl(control)) { dom.append(button, dom.$('i.codicon.codicon-zap')); }
			if (control.category === 'mode') {
				const kind = control.options.find(option => option.value === control.current)?.kind;
				button.classList.toggle('full-access', isFullAccessMode(kind ?? ''));
				const icon = button.querySelector<HTMLElement>('.approval-mode-icon');
				if (icon) { renderApprovalIcon(icon, kind); }
			}
			button.setAttribute('aria-label', control.name);
			let label = button.querySelector<HTMLElement>('.dropdown-label');
			if (!label) { label = dom.append(button, dom.$('span.dropdown-label')); dom.append(button, dom.$('i.codicon.codicon-chevron-down')); }
			label.textContent = control.options.find(option => option.value === control.current)?.name ?? control.current;
			button.onclick = () => onOpen(button, control.configId);
		}
	}
	private modelProviderLogo!: HTMLElement;
	private contextWindowButton!: HTMLElement;
	private contextWindowTooltip!: HTMLElement;
	private contextWindowPercent!: HTMLElement;
	private contextWindowTokenLine!: HTMLElement;
	private fileInput!: HTMLInputElement;
	private readonly composerHeader: HTMLElement;
	private workspaceLabel!: HTMLElement;
	private workspaceLabelText!: HTMLElement;
	private workspaceLabelChevron: HTMLElement | undefined;
	private slashCommandItems: ICleanSlateSlashCommandItem[] = [];
	private selectedSlashCommandIndex = 0;
	private suppressAnnotationRefsUntilClear = false;

	constructor(container: HTMLElement, private readonly options: ICleanSlateComposerViewOptions) {
		this.inputContainer = dom.append(container, dom.$('.cleanSlate-chat-input-container'));
		this.inputContainer.classList.toggle('compact', options.compact === true);
		this.commandPopup = dom.append(this.inputContainer, dom.$('.cleanSlate-agent-popup'));
		this.composerHeader = dom.append(this.inputContainer, dom.$('.cleanSlate-composer-header'));

		this.renderWorkspaceLabel();
		this.buildAgentSelector();

		if (options.queue) {
			this.queueView = new CleanSlateMessageQueueView(this.inputContainer, options.queue, () => this.focus());
		}
		this.inputBox = dom.append(this.inputContainer, dom.$('.cleanSlate-input-box'));
		this.imagePreviewContainer = dom.append(this.inputBox, dom.$('.cleanSlate-image-preview-container'));
		this.imagePreviewContainer.style.display = 'none';

		this.options.mountPanels(this.inputBox);

		this.selectionRefsContainer = dom.append(this.inputBox, dom.$('.cleanSlate-selection-refs'));
		this.selectionRefsContainer.style.display = 'none';

		this.annotationRefsContainer = dom.append(this.inputBox, dom.$('.cleanSlate-annotation-refs'));
		this.annotationRefsContainer.style.display = 'none';

		this.inputElement = dom.append(this.inputBox, dom.$('textarea.cleanSlate-chat-input')) as HTMLTextAreaElement;
		this.inputElement.placeholder = 'Ask anything (⌘L)';
		this.inputElement.rows = 1;
		if (this.options.compact) {
			this.inputElement.style.minHeight = '24px';
			this.inputElement.style.maxHeight = '72px';
		}
		this.resizeInput();

		const inputFooter = dom.append(this.inputBox, dom.$('.cleanSlate-input-footer'));
		const leftFooter = dom.append(inputFooter, dom.$('.cleanSlate-footer-left'));
		this.buildLeftFooter(leftFooter);
		const rightFooter = dom.append(inputFooter, dom.$('.cleanSlate-footer-right'));
		this.buildRightFooter(rightFooter);
		this.fileInput = this.buildFileInput();
		this.registerInputEvents();
	}

	getInputElement(): HTMLTextAreaElement {
		return this.inputElement;
	}

	getValue(): string {
		return this.inputElement.value;
	}

	setValue(value: string): void {
		if (this.inputElement.value === value) {
			return;
		}
		this.inputElement.value = value;
		this.resizeInput();
		this.updateQueueButton();
		this.options.onDidInputChange?.();
	}

	clearValue(): void {
		this.setValue('');
	}

	focus(): void {
		this.inputElement.focus();
	}

	setPlaceholder(placeholder: string): void {
		this.inputElement.placeholder = placeholder;
	}

	updateQueuedMessages(state: ICleanSlateMessageQueueState): void {
		this.queueView?.update(state);
	}

	private updateQueueButton(): void {
		const visible = this.isGenerating && !!this.options.queue && !this.inputElement.readOnly
			&& (this.inputElement.value.trim().length > 0 || this.imagePreviewContainer.childElementCount > 0);
		this.queueButton.style.display = visible ? '' : 'none';
	}

	setCommandApprovalPending(isPending: boolean): void {
		this.inputElement.readOnly = isPending;
		this.inputElement.setAttribute('aria-readonly', String(isPending));
		this.inputBox.classList.toggle('command-approval-pending', isPending);
		this.updateQueueButton();
		if (isPending) {
			this.hideCommandPopup();
		}
	}

	setGenerating(isGenerating: boolean): void {
		this.isGenerating = isGenerating;
		this.interactionModeButton.disabled = isGenerating || this.isSavingInteractionMode;
		if (isGenerating) { this.closeInteractionModeMenu(); }
		const html = isGenerating
			? '<i class="codicon codicon-debug-stop"></i>'
			: '<i class="codicon codicon-arrow-right"></i>';
		this.sendButton.innerHTML = (policy ? policy.createHTML(html) : html) as unknown as string;
		this.sendButton.setAttribute('aria-busy', String(isGenerating));
		this.sendButton.setAttribute('aria-label', isGenerating ? 'Stop generation' : 'Send message');
		this.sendButton.title = isGenerating ? 'Stop generation' : 'Send message';
		this.updateQueueButton();
	}

	updateModel(label: string, warning: boolean, provider: AIProvider, model: string | undefined): void {
		const labelElement = this.modelDropdown.querySelector('.dropdown-label') as HTMLElement | null;
		if (!labelElement) {
			return;
		}

		labelElement.textContent = label;
		labelElement.style.color = warning ? 'var(--vscode-notificationsWarningIcon-foreground)' : '';
		this.modelDropdown.title = `Model: ${label}`;
		setCleanSlateProviderLogo(this.modelProviderLogo, provider, model);
	}

	updateAgent(name: string, iconPath?: Parameters<typeof FileAccess.asBrowserUri>[0], monochromeIcon = false): void {
		if (!this.agentDropdown) { return; }
		const logo = this.agentDropdown.querySelector<HTMLElement>('.cleanSlate-agent-logo');
		const label = this.agentDropdown.querySelector<HTMLElement>('.cleanSlate-agent-label');
		if (!logo || !label) { return; }
		label.textContent = name;
		logo.classList.toggle('is-cleanslate', !iconPath && name === 'CleanSlate');
		this.agentDropdown.title = `Agent: ${name}`;
		this.agentDropdown.setAttribute('aria-label', `Agent: ${name}`);
		const path = iconPath ?? 'vs/workbench/contrib/cleanSlate/browser/media/logo.png';
		const logoUrl = asCSSUrl(FileAccess.asBrowserUri(path));
		logo.style.maskImage = monochromeIcon ? logoUrl : '';
		logo.style.webkitMaskImage = monochromeIcon ? logoUrl : '';
		logo.style.backgroundImage = monochromeIcon ? '' : logoUrl;
		logo.style.backgroundColor = monochromeIcon ? 'currentColor' : 'transparent';
	}

	setExternalRuntime(agentName: string | undefined, logoPath?: Parameters<typeof FileAccess.asBrowserUri>[0], onModelSelect?: (anchor: HTMLElement) => void, monochromeLogo = false): void {
		const external = !!agentName;
		if (external) { this.closeInteractionModeMenu(); }
		if (!external) { this.externalControls?.remove(); this.externalControls = undefined; }
		if (!external) {
			this.reasoningDropdown.onclick = () => this.options.onReasoningSelector(this.reasoningDropdown);
			this.editModeChip.onclick = () => this.options.onEditModeSelector?.(this.editModeChip);
		}
		this.interactionModePicker.style.display = external || !this.options.onInteractionModeChange ? 'none' : '';
		this.reasoningDropdown.style.display = external ? 'none' : '';
		this.editModeChip.style.display = external || this.interactionMode === 'chat' || !this.options.onEditModeSelector ? 'none' : '';
		this.contextWindowButton.style.display = '';
		this.planModeChip.style.display = 'none';
		this.modelDropdown.classList.toggle('external-runtime', external);
		this.modelDropdown.onclick = external ? (onModelSelect ? () => onModelSelect(this.modelDropdown) : null) : () => this.options.onModelSelector(this.modelDropdown);
		const label = this.modelDropdown.querySelector('.dropdown-label') as HTMLElement | null;
		const chevron = this.modelDropdown.querySelector('.codicon-chevron-down') as HTMLElement | null;
		if (external && label) { label.textContent = agentName; }
		if (external) {
			const logoUrl = logoPath ? asCSSUrl(FileAccess.asBrowserUri(logoPath)) : '';
			this.modelProviderLogo.style.display = logoPath ? '' : 'none';
			this.modelProviderLogo.style.maskImage = monochromeLogo ? logoUrl : '';
			this.modelProviderLogo.style.webkitMaskImage = monochromeLogo ? logoUrl : '';
			this.modelProviderLogo.style.backgroundImage = monochromeLogo ? '' : logoUrl;
			this.modelProviderLogo.style.backgroundSize = 'contain';
			this.modelProviderLogo.style.backgroundRepeat = 'no-repeat';
			this.modelProviderLogo.style.backgroundColor = monochromeLogo ? '' : 'transparent';
		} else {
			this.modelProviderLogo.style.maskImage = '';
			this.modelProviderLogo.style.webkitMaskImage = '';
			this.modelProviderLogo.style.backgroundImage = '';
			this.modelProviderLogo.style.backgroundColor = '';
		}
		if (chevron) { chevron.style.display = external && !onModelSelect ? 'none' : ''; }
		this.modelDropdown.title = external ? `Model: ${agentName}` : this.modelDropdown.title;
	}

	updateReasoning(label: string): void {
		if (this.modelDropdown.classList.contains('external-runtime')) { return; }
		const labelElement = this.reasoningDropdown.querySelector('.dropdown-label') as HTMLElement | null;
		if (labelElement) {
			labelElement.textContent = label;
		}
		this.reasoningDropdown.title = `Reasoning level: ${label}`;
	}

	updateInteractionMode(mode: 'agent' | 'chat'): void {
		this.interactionMode = mode;
		this.interactionModePicker.dataset.mode = mode;
		const label = mode === 'chat' ? 'Chat' : 'Agent';
		this.interactionModeLabel.textContent = label;
		this.interactionModeIcon.className = `codicon codicon-${mode === 'chat' ? 'comment' : 'sparkle'}`;
		this.interactionModeButton.setAttribute('aria-label', `Interaction mode: ${label}`);
		for (const option of this.interactionModeMenu.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')) {
			option.setAttribute('aria-checked', String(option.dataset.mode === mode));
		}
		const external = this.modelDropdown.classList.contains('external-runtime');
		this.editModeChip.style.display = external || mode === 'chat' || !this.options.onEditModeSelector ? 'none' : '';
		if (mode === 'chat') {
			this.planModeChip.style.display = 'none';
			this.hideCommandPopup();
		}
	}

	updatePlanMode(isActive: boolean): void {
		if (this.interactionMode === 'chat' || this.modelDropdown?.classList.contains('external-runtime')) { this.planModeChip.style.display = 'none'; return; }
		this.planModeChip.classList.toggle('active', isActive);
		this.planModeChip.style.display = isActive ? 'inline-flex' : 'none';
		this.planModeChip.setAttribute('aria-pressed', isActive ? 'true' : 'false');
		this.planModeChip.title = isActive ? 'Turn Plan mode off' : 'Plan mode is off';
	}

	updateEditMode(mode: CleanSlateEditMode): void {
		if (this.modelDropdown.classList.contains('external-runtime')) { return; }
		const auto = mode === 'auto' || mode === 'full';
		this.editModeChip.classList.toggle('full-access', mode === 'full');
		const icon = this.editModeChip.querySelector<HTMLElement>('.approval-mode-icon');
		if (icon) { renderApprovalIcon(icon, mode === 'full' ? 'unrestricted' : auto ? 'automatic-review' : 'approval-required'); }
		this.editModeChipLabel.textContent = formatCleanSlateEditMode(mode === 'manual' ? 'accept-edits' : mode);
		this.editModeChip.classList.toggle('active', auto);
		this.editModeChip.setAttribute('aria-pressed', auto ? 'true' : 'false');
		this.editModeChip.title = `${getCleanSlateEditModeDescription(mode === 'manual' ? 'accept-edits' : mode)}. Click to change.`;
	}

	updateContextWindowUsage(usage: ICleanSlateContextWindowUsage | null): void {
		if (!usage) {
			this.contextWindowButton.style.setProperty('--cleanSlate-context-window-used', '0%');
			this.contextWindowButton.setAttribute('aria-label', 'Context window: waiting for agent usage');
			this.contextWindowPercent.textContent = 'Waiting for agent usage';
			this.contextWindowTokenLine.textContent = 'Updates when the agent reports token usage.';
			return;
		}
		const maxTokens = Math.max(1, Math.floor(usage.maxTokens));
		const usedTokens = Math.max(0, Math.floor(usage.usedTokens));
		const percent = Math.max(0, Math.min(100, Math.round(usage.percent)));
		const remainingPercent = Math.max(0, 100 - percent);
		const tokenLine = `${this.formatTokenCount(usedTokens)} / ${this.formatTokenCount(maxTokens)} tokens used`;
		const percentLine = `${percent}% used (${remainingPercent}% left)`;
		const label = `Context window: ${percentLine}, ${tokenLine}`;

		this.contextWindowButton.style.setProperty('--cleanSlate-context-window-used', `${percent}%`);
		this.contextWindowButton.setAttribute('aria-label', label);
		this.contextWindowPercent.textContent = percentLine;
		this.contextWindowTokenLine.textContent = tokenLine;
	}

	updateWorkspaceLabel(workspaceName: string | undefined): void {
		const label = workspaceName?.trim();
		if (!this.workspaceLabel || !this.workspaceLabelText) {
			return;
		}
		const visible = !this.options.compact && !!label;
		this.workspaceLabel.style.display = visible ? 'flex' : 'none';
		this.inputContainer.classList.toggle('has-workspace-label', visible);
		this.workspaceLabelText.textContent = label ?? '';
	}

	setWorkspaceSelectorEnabled(enabled: boolean): void {
		if (!(this.workspaceLabel instanceof HTMLButtonElement)) {
			return;
		}
		this.workspaceLabel.disabled = !enabled;
		this.workspaceLabel.setAttribute('aria-disabled', enabled ? 'false' : 'true');
		this.workspaceLabel.classList.toggle('workspace-selector-disabled', !enabled);
		if (this.workspaceLabelChevron) {
			this.workspaceLabelChevron.style.display = enabled ? '' : 'none';
		}
	}

	renderImagePreviews(pendingImages: readonly string[]): void {
		this.drawImagePreviews(pendingImages);
		this.updateQueueButton();
	}

	private drawImagePreviews(pendingImages: readonly string[]): void {
		dom.clearNode(this.imagePreviewContainer);
		if (pendingImages.length === 0) {
			this.imagePreviewContainer.style.display = 'none';
			return;
		}

		this.imagePreviewContainer.style.display = 'flex';
		this.imagePreviewContainer.style.flexWrap = 'wrap';
		this.imagePreviewContainer.style.gap = '8px';
		this.imagePreviewContainer.style.marginBottom = '8px';
		this.imagePreviewContainer.style.padding = '4px';

		pendingImages.forEach((img, index) => {
			const wrapper = dom.append(this.imagePreviewContainer, dom.$('.cleanSlate-image-preview'));
			wrapper.style.position = 'relative';

			const imageEl = dom.append(wrapper, dom.$('img')) as HTMLImageElement;
			imageEl.src = img;
			imageEl.style.width = '60px';
			imageEl.style.height = '60px';
			imageEl.style.objectFit = 'cover';
			imageEl.style.borderRadius = '6px';
			imageEl.style.border = '1px solid var(--cleanSlate-border)';

			const removeBtn = dom.append(wrapper, dom.$('.cleanSlate-image-remove'));
			removeBtn.style.position = 'absolute';
			removeBtn.style.top = '-4px';
			removeBtn.style.right = '-4px';
			removeBtn.style.background = 'var(--vscode-button-secondaryBackground)';
			removeBtn.style.color = 'var(--vscode-button-secondaryForeground)';
			removeBtn.style.borderRadius = '50%';
			removeBtn.style.width = '16px';
			removeBtn.style.height = '16px';
			removeBtn.style.display = 'flex';
			removeBtn.style.justifyContent = 'center';
			removeBtn.style.alignItems = 'center';
			removeBtn.style.cursor = 'pointer';

			const icon = dom.append(removeBtn, dom.$('i.codicon.codicon-close'));
			icon.style.fontSize = '10px';
			removeBtn.onclick = () => this.options.onImageRemoved(index);
		});
	}

	updateSelectionReferences(references: readonly ICleanSlateEditorSelectionReference[]): void {
		dom.clearNode(this.selectionRefsContainer);
		if (references.length === 0) {
			this.selectionRefsContainer.style.display = 'none';
			return;
		}

		this.selectionRefsContainer.style.display = 'flex';
		this.selectionRefsContainer.style.flexWrap = 'wrap';
		this.selectionRefsContainer.style.gap = '6px';
		this.selectionRefsContainer.style.margin = '0 0 8px 0';

		references.forEach((reference, index) => {
			const chip = dom.append(this.selectionRefsContainer, dom.$('.cleanSlate-selection-ref')) as HTMLElement;
			dom.append(chip, dom.$('i.codicon.codicon-symbol-file'));
			const label = dom.append(chip, dom.$('span'));
			label.textContent = formatCleanSlateSelectionReferenceLabel(reference);
			chip.title = `${reference.uri.fsPath || reference.uri.toString()}\n${reference.selectedText.slice(0, 1000)}`;

			const deleteBtn = dom.append(chip, dom.$('button.cleanSlate-selection-ref-delete')) as HTMLButtonElement;
			deleteBtn.type = 'button';
			deleteBtn.title = 'Remove selection';
			deleteBtn.setAttribute('aria-label', deleteBtn.title);
			dom.append(deleteBtn, dom.$('i.codicon.codicon-close'));
			deleteBtn.onclick = (event) => {
				event.preventDefault();
				event.stopPropagation();
				this.options.onRemoveSelectionReference(index);
			};
		});
	}

	updateAnnotationReferences(annotations: readonly ICleanSlateBrowserAnnotation[]): void {
		const visibleAnnotations = this.suppressAnnotationRefsUntilClear ? [] : annotations;
		dom.clearNode(this.annotationRefsContainer);
		if (visibleAnnotations.length === 0) {
			this.annotationRefsContainer.style.display = 'none';
			return;
		}

		this.annotationRefsContainer.style.display = 'flex';
		this.annotationRefsContainer.style.flexWrap = 'wrap';
		this.annotationRefsContainer.style.gap = '6px';
		this.annotationRefsContainer.style.margin = '0 0 8px 0';

		const chip = dom.append(this.annotationRefsContainer, dom.$('.cleanSlate-annotation-ref')) as HTMLElement;
		dom.append(chip, dom.$('i.codicon.codicon-comment-discussion'));
		dom.append(chip, dom.$('span')).textContent = visibleAnnotations.length === 1 ? '1 annotation' : `${visibleAnnotations.length} annotations`;
		chip.title = visibleAnnotations
			.slice(0, 5)
			.map((annotation, index) => `@${index + 1}: ${[annotation.text, annotation.label].filter(Boolean).join(' - ')}`)
			.join('\n');
		chip.style.border = '1px solid var(--vscode-input-border, var(--cleanSlate-border))';
		chip.style.background = 'var(--vscode-button-secondaryBackground, var(--cleanSlate-subtle-background))';
		chip.style.color = 'var(--vscode-button-secondaryForeground, var(--vscode-foreground))';
		chip.style.borderRadius = '999px';
		chip.style.padding = '4px 10px';
		chip.style.fontSize = '12px';
		chip.style.cursor = 'default';
		chip.style.display = 'inline-flex';
		chip.style.alignItems = 'center';
		chip.style.gap = '6px';

		const deleteBtn = dom.append(chip, dom.$('button.cleanSlate-annotation-ref-delete')) as HTMLButtonElement;
		deleteBtn.type = 'button';
		deleteBtn.title = visibleAnnotations.length === 1 ? 'Delete annotation' : 'Delete annotations';
		deleteBtn.setAttribute('aria-label', deleteBtn.title);
		dom.append(deleteBtn, dom.$('i.codicon.codicon-close'));
		deleteBtn.style.border = '0';
		deleteBtn.style.background = 'transparent';
		deleteBtn.style.color = 'inherit';
		deleteBtn.style.padding = '0';
		deleteBtn.style.margin = '0 0 0 2px';
		deleteBtn.style.width = '16px';
		deleteBtn.style.height = '16px';
		deleteBtn.style.display = 'inline-grid';
		deleteBtn.style.placeItems = 'center';
		deleteBtn.style.cursor = 'pointer';
		deleteBtn.style.opacity = '0.78';
		deleteBtn.onclick = (event) => {
			event.preventDefault();
			event.stopPropagation();
			this.options.onDeleteAnnotations(visibleAnnotations);
		};
	}

	suppressAnnotationReferences(): void {
		this.suppressAnnotationRefsUntilClear = true;
		this.updateAnnotationReferences([]);
	}

	clearAnnotationSuppression(annotations: readonly ICleanSlateBrowserAnnotation[]): void {
		this.suppressAnnotationRefsUntilClear = false;
		this.updateAnnotationReferences(annotations);
	}

	private buildLeftFooter(leftFooter: HTMLElement): void {
		const photoBtn = dom.append(leftFooter, dom.$('button.cleanSlate-dropdown.photo-button')) as HTMLButtonElement;
		photoBtn.type = 'button';
		photoBtn.title = 'Upload screenshot or image';
		photoBtn.setAttribute('aria-label', 'Upload screenshot or image');
		dom.append(photoBtn, dom.$('i.codicon.codicon-attach'));
		photoBtn.onclick = () => this.fileInput.click();

		this.reasoningDropdown = dom.append(leftFooter, dom.$('.cleanSlate-dropdown.mode-dropdown.reasoning-dropdown'));
		this.reasoningDropdown.setAttribute('aria-label', 'Reasoning level');
		this.reasoningDropdown.title = 'Reasoning level';
		const reasoningLabel = dom.append(this.reasoningDropdown, dom.$('span.dropdown-label'));
		reasoningLabel.textContent = 'None';
		dom.append(this.reasoningDropdown, dom.$('i.codicon.codicon-chevron-down'));
		this.reasoningDropdown.onclick = () => this.options.onReasoningSelector(this.reasoningDropdown);

		this.planModeChip = dom.append(leftFooter, dom.$('button.cleanSlate-plan-mode-chip')) as HTMLButtonElement;
		(this.planModeChip as HTMLButtonElement).type = 'button';
		dom.append(this.planModeChip, dom.$('i.codicon.codicon-checklist'));
		dom.append(this.planModeChip, dom.$('span')).textContent = 'Plan';
		this.planModeChip.onclick = () => this.options.onPlanModeDisabled();
		this.updatePlanMode(false);

		this.modelDropdown = dom.append(leftFooter, dom.$('.cleanSlate-dropdown.model-dropdown'));
		this.modelDropdown.setAttribute('aria-label', 'Model');
		this.modelDropdown.title = 'Model';
		this.modelProviderLogo = dom.append(this.modelDropdown, dom.$('.model-provider-logo'));
		this.modelProviderLogo.style.display = 'none';
		const modelLabel = dom.append(this.modelDropdown, dom.$('span.dropdown-label'));
		modelLabel.textContent = 'Loading...';
		dom.append(this.modelDropdown, dom.$('i.codicon.codicon-chevron-down'));
		this.modelDropdown.onclick = () => this.options.onModelSelector(this.modelDropdown);

		this.editModeChip = dom.append(leftFooter, dom.$('button.cleanSlate-edit-mode-chip')) as HTMLButtonElement;
		(this.editModeChip as HTMLButtonElement).type = 'button';
		dom.append(this.editModeChip, dom.$('i.codicon.codicon-shield.approval-mode-icon'));
		this.editModeChipLabel = dom.append(this.editModeChip, dom.$('span.dropdown-label'));
		dom.append(this.editModeChip, dom.$('i.codicon.codicon-chevron-down'));
		this.editModeChip.onclick = () => this.options.onEditModeSelector?.(this.editModeChip);
		this.updateEditMode('manual');
		this.editModeChip.style.display = this.options.onEditModeSelector ? '' : 'none';

		this.buildContextWindowIndicator(leftFooter);
	}

	private renderWorkspaceLabel(): void {
		const workspaceName = this.options.workspaceName?.trim();
		this.workspaceLabel = dom.append(this.composerHeader, dom.$(this.options.onWorkspaceSelector ? 'button.cleanSlate-workspace-label' : '.cleanSlate-workspace-label'));
		if (this.workspaceLabel instanceof HTMLButtonElement) {
			this.workspaceLabel.type = 'button';
		}
		dom.append(this.workspaceLabel, dom.$('i.codicon.codicon-folder'));
		this.workspaceLabelText = dom.append(this.workspaceLabel, dom.$('span'));
		if (this.options.onWorkspaceSelector) {
			this.workspaceLabelChevron = dom.append(this.workspaceLabel, dom.$('i.codicon.codicon-chevron-down'));
			this.workspaceLabelChevron.style.display = 'none';
			this.workspaceLabel.onclick = () => this.options.onWorkspaceSelector?.(this.workspaceLabel);
		}
		this.updateWorkspaceLabel(workspaceName);
	}

	private buildRightFooter(rightFooter: HTMLElement): void {
		this.buildInteractionModePicker(rightFooter);
		this.queueButton = dom.append(rightFooter, dom.$('button.cleanSlate-queue-button')) as HTMLButtonElement;
		this.queueButton.type = 'button';
		this.queueButton.title = 'Queue message (Enter)';
		this.queueButton.setAttribute('aria-label', 'Queue message');
		this.queueButton.style.display = 'none';
		dom.append(this.queueButton, dom.$('i.codicon.codicon-arrow-right'));
		this.queueButton.onclick = () => this.options.onSubmit();
		this.sendButton = dom.append(rightFooter, dom.$('button.cleanSlate-send-button')) as HTMLButtonElement;
		this.sendButton.type = 'button';
		this.sendButton.setAttribute('aria-label', 'Send message');
		this.sendButton.title = 'Send message';
		dom.append(this.sendButton, dom.$('i.codicon.codicon-arrow-right'));
		this.sendButton.onclick = () => {
			if (this.sendButton.getAttribute('aria-busy') === 'true' && this.options.onStop) {
				this.options.onStop();
			} else {
				this.options.onSubmit();
			}
		};
	}

	private buildInteractionModePicker(parent: HTMLElement): void {
		const picker = this.interactionModePicker = dom.append(parent, dom.$('div.cleanSlate-interaction-mode'));
		picker.style.display = this.options.onInteractionModeChange ? '' : 'none';
		const menuId = `cleanslate-interaction-mode-${++CleanSlateComposerView.nextInteractionModeGroupId}`;
		const trigger = this.interactionModeButton = dom.append(picker, dom.$<HTMLButtonElement>('button.interaction-mode-trigger'));
		trigger.type = 'button';
		trigger.setAttribute('aria-haspopup', 'menu');
		trigger.setAttribute('aria-expanded', 'false');
		trigger.setAttribute('aria-controls', menuId);
		this.interactionModeIcon = dom.append(trigger, dom.$('i.codicon'));
		this.interactionModeIcon.setAttribute('aria-hidden', 'true');
		this.interactionModeLabel = dom.append(trigger, dom.$('span.interaction-mode-label'));
		dom.append(trigger, dom.$('i.codicon.codicon-chevron-down')).setAttribute('aria-hidden', 'true');
		trigger.onclick = event => {
			event.preventDefault();
			this.openInteractionModeMenu();
		};
		trigger.onkeydown = event => {
			if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
				event.preventDefault();
				this.openInteractionModeMenu(event.key === 'ArrowDown' ? 'first' : 'last');
			}
		};

		const menu = this.interactionModeMenu = dom.append(picker, dom.$('div.interaction-mode-menu'));
		menu.id = menuId;
		menu.setAttribute('popover', 'auto');
		menu.setAttribute('role', 'menu');
		menu.setAttribute('aria-label', 'Interaction mode');
		trigger.popoverTargetElement = menu;
		dom.append(menu, dom.$('div.interaction-mode-heading')).textContent = 'Interaction mode';
		for (const entry of [
			{ mode: 'chat', label: 'Chat', icon: 'comment', description: 'Ask questions and explore your project' },
			{ mode: 'agent', label: 'Agent', icon: 'sparkle', description: 'Make changes and run commands' }
		] as const) {
			const option = dom.append(menu, dom.$<HTMLButtonElement>('button.interaction-mode-option'));
			option.type = 'button';
			option.tabIndex = -1;
			option.dataset.mode = entry.mode;
			option.setAttribute('role', 'menuitemradio');
			option.setAttribute('aria-label', entry.label);
			dom.append(option, dom.$(`i.interaction-mode-option-icon.codicon.codicon-${entry.icon}`)).setAttribute('aria-hidden', 'true');
			const copy = dom.append(option, dom.$('span.interaction-mode-copy'));
			dom.append(copy, dom.$('span.interaction-mode-name')).textContent = entry.label;
			const description = dom.append(copy, dom.$('span.interaction-mode-description'));
			description.id = `${menuId}-${entry.mode}-description`;
			description.textContent = entry.description;
			option.setAttribute('aria-describedby', description.id);
			dom.append(option, dom.$('i.interaction-mode-check.codicon.codicon-check')).setAttribute('aria-hidden', 'true');
			option.onclick = () => {
				this.closeInteractionModeMenu(true);
				void this.selectInteractionMode(entry.mode);
			};
		}
		menu.addEventListener('toggle', () => {
			if (!menu.matches(':popover-open')) { this.closeInteractionModeMenu(); }
		});
		picker.addEventListener('focusout', event => {
			if (!picker.contains(event.relatedTarget as Node | null)) { this.closeInteractionModeMenu(); }
		});
		menu.onkeydown = event => {
			const options = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'));
			const index = options.indexOf(menu.ownerDocument.activeElement as HTMLButtonElement);
			if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
				event.preventDefault();
				const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
				options[next]?.focus();
			} else if (event.key === 'Escape') {
				event.preventDefault();
				event.stopPropagation();
				this.closeInteractionModeMenu(true);
			}
		};
		this.interactionModeError = dom.append(picker, dom.$('span.interaction-mode-error'));
		this.interactionModeError.id = `${menuId}-error`;
		this.interactionModeError.setAttribute('role', 'status');
		trigger.setAttribute('aria-describedby', this.interactionModeError.id);
		this.updateInteractionMode(this.interactionMode);
	}

	private openInteractionModeMenu(focus?: 'first' | 'last'): void {
		if (this.interactionModeButton.disabled) { return; }
		const menu = this.interactionModeMenu;
		if (menu.matches(':popover-open')) {
			this.closeInteractionModeMenu(true);
			return;
		}
		this.hideCommandPopup();
		menu.showPopover({ source: this.interactionModeButton });
		const anchor = this.interactionModeButton.getBoundingClientRect();
		const viewport = menu.ownerDocument.documentElement;
		const gap = 8;
		const margin = 12;
		const left = Math.max(margin, Math.min(anchor.right - menu.offsetWidth, viewport.clientWidth - menu.offsetWidth - margin));
		const top = anchor.top >= menu.offsetHeight + gap + margin ? anchor.top - menu.offsetHeight - gap : Math.max(margin, Math.min(anchor.bottom + gap, viewport.clientHeight - menu.offsetHeight - margin));
		menu.style.left = `${Math.round(left)}px`;
		menu.style.top = `${Math.round(top)}px`;
		this.interactionModePicker.classList.add('is-open');
		this.interactionModeButton.setAttribute('aria-expanded', 'true');
		const options = menu.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]');
		(focus === 'first' ? options[0] : focus === 'last' ? options[options.length - 1] : menu.querySelector<HTMLButtonElement>('[aria-checked="true"]'))?.focus();
	}

	private closeInteractionModeMenu(restoreFocus = false): void {
		if (this.interactionModeMenu.matches(':popover-open')) { this.interactionModeMenu.hidePopover(); }
		this.interactionModePicker.classList.remove('is-open');
		this.interactionModeButton.setAttribute('aria-expanded', 'false');
		if (restoreFocus) { this.interactionModeButton.focus(); }
	}

	private async selectInteractionMode(mode: 'agent' | 'chat'): Promise<void> {
		if (this.isSavingInteractionMode || this.isGenerating || mode === this.interactionMode) return;
		const picker = this.interactionModePicker;
		const document = picker.ownerDocument;
		const hadFocus = picker.contains(document.activeElement);
		const previous = this.interactionMode;
		this.isSavingInteractionMode = true;
		picker.setAttribute('aria-busy', 'true');
		picker.removeAttribute('aria-invalid');
		this.interactionModeButton.disabled = true;
		this.interactionModeError.textContent = '';
		try {
			await this.options.onInteractionModeChange?.(mode);
			this.updateInteractionMode(mode);
		} catch (error) {
			this.updateInteractionMode(previous);
			picker.setAttribute('aria-invalid', 'true');
			this.interactionModeError.textContent = error instanceof Error && error.message ? error.message : 'Unable to change mode.';
		} finally {
			this.isSavingInteractionMode = false;
			picker.removeAttribute('aria-busy');
			this.interactionModeButton.disabled = this.isGenerating;
			if (hadFocus && document.activeElement === document.body && !this.interactionModeButton.disabled && picker.style.display !== 'none') {
				this.interactionModeButton.focus();
			}
		}
	}

	private buildAgentSelector(): void {
		if (this.options.onAgentSelector) {
			const row = dom.append(this.composerHeader, dom.$('.cleanSlate-agent-selector-row'));
			this.agentDropdown = dom.append(row, dom.$('button.cleanSlate-agent-dropdown')) as HTMLButtonElement;
			this.agentDropdown.type = 'button';
			dom.append(this.agentDropdown, dom.$('span.cleanSlate-agent-logo'));
			dom.append(this.agentDropdown, dom.$('span.cleanSlate-agent-label'));
			dom.append(this.agentDropdown, dom.$('i.codicon.codicon-chevron-down'));
			this.agentDropdown.onclick = () => this.options.onAgentSelector?.(this.agentDropdown!);
			this.updateAgent('CleanSlate');
		}
	}

	private buildContextWindowIndicator(parent: HTMLElement): void {
		this.contextWindowButton = dom.append(parent, dom.$('button.cleanSlate-context-window-button')) as HTMLButtonElement;
		(this.contextWindowButton as HTMLButtonElement).type = 'button';
		dom.append(this.contextWindowButton, dom.$('span.cleanSlate-context-window-ring'));

		this.contextWindowTooltip = dom.append(this.contextWindowButton, dom.$('.cleanSlate-context-window-tooltip'));
		dom.append(this.contextWindowTooltip, dom.$('.cleanSlate-context-window-tooltip-title')).textContent = 'Context window:';
		this.contextWindowPercent = dom.append(this.contextWindowTooltip, dom.$('.cleanSlate-context-window-tooltip-percent'));
		this.contextWindowTokenLine = dom.append(this.contextWindowTooltip, dom.$('.cleanSlate-context-window-tooltip-tokens'));

		const scheduleTooltipPosition = () => {
			this.contextWindowTooltip.classList.remove('is-positioned');
			window.requestAnimationFrame(() => this.positionContextWindowTooltip());
		};
		this.contextWindowButton.addEventListener('mouseenter', scheduleTooltipPosition);
		this.contextWindowButton.addEventListener('focus', scheduleTooltipPosition);
		this.contextWindowButton.addEventListener('mouseleave', () => this.contextWindowTooltip.classList.remove('is-positioned'));
		this.contextWindowButton.addEventListener('blur', () => this.contextWindowTooltip.classList.remove('is-positioned'));
	}

	private positionContextWindowTooltip(): void {
		const tooltip = this.contextWindowTooltip;
		const buttonRect = this.contextWindowButton.getBoundingClientRect();
		const containerRect = this.inputContainer.getBoundingClientRect();
		const previousDisplay = tooltip.style.display;
		const previousVisibility = tooltip.style.visibility;
		const wasHidden = window.getComputedStyle(tooltip).display === 'none';

		if (wasHidden) {
			tooltip.style.display = 'block';
			tooltip.style.visibility = 'hidden';
		}

		const tooltipRect = tooltip.getBoundingClientRect();
		const tooltipWidth = tooltipRect.width || 190;
		const tooltipHeight = tooltipRect.height || 88;
		const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
		const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
		const margin = 8;
		const minLeft = Math.max(margin, containerRect.left + margin);
		const maxLeft = Math.min(viewportWidth - tooltipWidth - margin, containerRect.right - tooltipWidth - margin);
		const preferredLeft = buttonRect.left + (buttonRect.width / 2) - (tooltipWidth / 2);
		const left = maxLeft >= minLeft
			? Math.min(Math.max(preferredLeft, minLeft), maxLeft)
			: Math.max(margin, Math.min(preferredLeft, viewportWidth - tooltipWidth - margin));
		const preferredTop = buttonRect.top - tooltipHeight - 12;
		const top = Math.min(Math.max(preferredTop, margin), viewportHeight - tooltipHeight - margin);

		tooltip.style.left = `${Math.round(left)}px`;
		tooltip.style.top = `${Math.round(top)}px`;

		if (wasHidden) {
			tooltip.style.display = previousDisplay;
			tooltip.style.visibility = previousVisibility;
		}

		tooltip.classList.add('is-positioned');
	}

	private formatTokenCount(tokens: number): string {
		if (tokens >= 1_000_000) {
			return `${Number((tokens / 1_000_000).toFixed(tokens >= 10_000_000 ? 0 : 1))}m`;
		}
		if (tokens >= 1_000) {
			return `${Number((tokens / 1_000).toFixed(tokens >= 10_000 ? 0 : 1))}k`;
		}
		return String(tokens);
	}

	private buildFileInput(): HTMLInputElement {
		const fileInput = dom.append(this.inputContainer, dom.$('input.cleanSlate-file-input')) as HTMLInputElement;
		fileInput.type = 'file';
		fileInput.accept = 'image/*';
		fileInput.multiple = true;
		fileInput.style.display = 'none';
		fileInput.onchange = () => {
			this.handleFiles(fileInput.files);
			fileInput.value = '';
		};
		return fileInput;
	}

	private registerInputEvents(): void {
		const imageDropTarget = this.options.imageDropTarget ?? this.inputBox;
		imageDropTarget.ondragover = (event) => {
			if (!event.dataTransfer?.types.includes('Files')) {
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			event.dataTransfer.dropEffect = 'copy';
			this.inputBox.classList.add('drag-over');
		};
		imageDropTarget.ondragleave = (event) => {
			const nextTarget = event.relatedTarget;
			if (nextTarget && imageDropTarget.contains(nextTarget as Node)) {
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			this.inputBox.classList.remove('drag-over');
		};
		imageDropTarget.ondrop = (event) => {
			if (!event.dataTransfer?.types.includes('Files')) {
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			this.inputBox.classList.remove('drag-over');
			this.handleFiles(event.dataTransfer.files);
		};
		this.inputElement.onkeydown = (event) => {
			if (this.options.onKeyDown?.(event)) {
				return;
			}
			if (this.inputElement.readOnly) {
				if (event.key === 'Escape' && this.options.onEscape?.()) {
					event.preventDefault();
					return;
				}
				if (event.key === 'Enter' && !event.shiftKey) {
					event.preventDefault();
					this.options.onSubmit();
				}
				return;
			}
			if (this.isCommandPopupVisible()) {
				if (event.key === 'Escape') {
					event.preventDefault();
					this.hideCommandPopup();
					return;
				}
				if (event.key === 'ArrowDown') {
					event.preventDefault();
					this.moveSlashCommandSelection(1);
					return;
				}
				if (event.key === 'ArrowUp') {
					event.preventDefault();
					this.moveSlashCommandSelection(-1);
					return;
				}
				if (event.key === 'Enter' && !event.shiftKey) {
					event.preventDefault();
					this.selectSlashCommand(this.slashCommandItems[this.selectedSlashCommandIndex]);
					return;
				}
			}
			if (event.key === 'Escape' && this.options.onEscape?.()) {
				event.preventDefault();
				return;
			}
			if (event.key === 'Enter' && !event.shiftKey) {
				event.preventDefault();
				this.options.onSubmit();
			}
		};
		this.inputElement.oninput = () => {
			this.resizeInput();
			this.updateQueueButton();
			if (this.inputElement.readOnly) {
				this.hideCommandPopup();
				return;
			}
			this.updateCommandPopup();
			this.options.onDidInputChange?.();
		};
	}

	private resizeInput(): void {
		if (this.inputElement.value.length === 0) {
			// Use the editor's one-line CSS floor for an empty draft. Measuring
			// height:auto can inherit a previous tall layout when reopening a chat.
			this.inputElement.style.height = this.options.compact ? '24px' : '0px';
			this.inputElement.style.overflowY = 'hidden';
			return;
		}
		this.inputElement.style.height = '0px';
		const scrollHeight = this.inputElement.scrollHeight;
		// Before the composer is attached and laid out, scrollHeight is 0.
		// Writing that back pins the textarea to zero height and clips the
		// placeholder, and nothing recomputes it until the user types. Leave the
		// height unset so the CSS min-height governs until a real measurement
		// is available.
		if (scrollHeight <= 0) {
			this.inputElement.style.height = '';
			return;
		}
		const maxHeight = this.options.compact ? 72 : CleanSlateComposerView.InputMaxHeight;
		const height = Math.min(scrollHeight, maxHeight);
		this.inputElement.style.height = `${height}px`;
		this.inputElement.style.overflowY = scrollHeight > maxHeight ? 'auto' : 'hidden';
	}

	private updateCommandPopup(): void {
		const value = this.inputElement.value;
		const query = this.getSlashCommandQuery(value);
		if (query === undefined) {
			this.hideCommandPopup();
			return;
		}
		dom.clearNode(this.commandPopup);
		this.slashCommandItems = this.getSlashCommandItems(query);
		this.selectedSlashCommandIndex = Math.min(this.selectedSlashCommandIndex, Math.max(0, this.slashCommandItems.length - 1));
		if (this.slashCommandItems.length === 0) {
			this.hideCommandPopup();
			return;
		}
		this.commandPopup.classList.add('visible');
		this.renderSlashCommandItems();
		this.positionCommandPopup();
	}

	private getSlashCommandQuery(value: string): string | undefined {
		const trimmedStart = value.trimStart();
		if (!trimmedStart.startsWith('/')) {
			return undefined;
		}
		if (/\s/.test(trimmedStart)) {
			return undefined;
		}
		return trimmedStart.slice(1).toLowerCase();
	}

	private getSlashCommandItems(query: string): ICleanSlateSlashCommandItem[] {
		const items: ICleanSlateSlashCommandItem[] = [
			{
				id: '/plan',
				label: 'Plan mode',
				description: 'Turn plan mode on',
				icon: 'codicon-checklist',
				kind: 'plan'
			},
			...Object.entries(SLASH_COMMANDS).map(([id, command]) => ({
				id,
				label: this.formatSlashCommandLabel(id),
				description: command.defaultMessage,
				icon: this.getSlashCommandIcon(id),
				kind: 'insert' as const
			}))
		];
		if (!query) {
			return items;
		}
		return items.filter(item => item.id.slice(1).includes(query) || item.label.toLowerCase().includes(query));
	}

	private renderSlashCommandItems(keepActiveItemVisible = false): void {
		dom.clearNode(this.commandPopup);
		for (const [index, command] of this.slashCommandItems.entries()) {
			const item = dom.append(this.commandPopup, dom.$('.cleanSlate-agent-popup-item'));
			dom.append(item, dom.$(`i.cleanSlate-agent-popup-icon.codicon.${command.icon}`));
			const content = dom.append(item, dom.$('.cleanSlate-agent-popup-content'));
			const titleRow = dom.append(content, dom.$('.cleanSlate-agent-popup-title-row'));
			dom.append(titleRow, dom.$('.cleanSlate-agent-popup-title')).textContent = command.label;
			dom.append(titleRow, dom.$('.cleanSlate-agent-popup-command')).textContent = command.id;
			dom.append(content, dom.$('.cleanSlate-agent-popup-desc')).textContent = command.description;
			item.onmouseenter = () => {
				if (this.selectedSlashCommandIndex !== index) {
					this.selectedSlashCommandIndex = index;
					this.syncSlashCommandSelection();
				}
			};
			item.onclick = () => this.selectSlashCommand(command);
		}
		this.syncSlashCommandSelection(keepActiveItemVisible);
	}

	private syncSlashCommandSelection(keepActiveItemVisible = false): void {
		let activeItem: HTMLElement | undefined;
		for (const [index, item] of Array.from(this.commandPopup.children).entries()) {
			const element = item as HTMLElement;
			const isActive = index === this.selectedSlashCommandIndex;
			element.classList.toggle('active', isActive);
			if (isActive) {
				activeItem = element;
			}
		}
		if (keepActiveItemVisible) {
			activeItem?.scrollIntoView({ block: 'nearest' });
		}
	}

	private positionCommandPopup(): void {
		const containerRect = this.inputContainer.getBoundingClientRect();
		const inputBoxRect = this.inputBox.getBoundingClientRect();
		const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
		const viewportMargin = 12;
		const left = Math.max(6, inputBoxRect.left - containerRect.left);
		const right = Math.max(6, containerRect.right - inputBoxRect.right);
		const bottom = Math.max(
			CleanSlateComposerView.CommandPopupGap,
			containerRect.bottom - inputBoxRect.top + CleanSlateComposerView.CommandPopupGap
		);
		const availableAboveInput = Math.max(
			CleanSlateComposerView.CommandPopupMinHeight,
			inputBoxRect.top - viewportMargin - CleanSlateComposerView.CommandPopupGap
		);
		const viewportLimit = Math.max(
			CleanSlateComposerView.CommandPopupMinHeight,
			viewportHeight - viewportMargin * 2
		);
		const contentHeight = this.commandPopup.scrollHeight || CleanSlateComposerView.CommandPopupMaxHeight;
		const maxHeight = Math.min(
			contentHeight,
			CleanSlateComposerView.CommandPopupMaxHeight,
			availableAboveInput,
			viewportLimit
		);

		this.commandPopup.style.setProperty('--cleanSlate-agent-popup-left', `${Math.round(left)}px`);
		this.commandPopup.style.setProperty('--cleanSlate-agent-popup-right', `${Math.round(right)}px`);
		this.commandPopup.style.setProperty('--cleanSlate-agent-popup-bottom', `${Math.round(bottom)}px`);
		this.commandPopup.style.setProperty('--cleanSlate-agent-popup-max-height', `${Math.round(maxHeight)}px`);
	}

	private moveSlashCommandSelection(delta: number): void {
		if (this.slashCommandItems.length === 0) {
			return;
		}
		this.selectedSlashCommandIndex = (this.selectedSlashCommandIndex + delta + this.slashCommandItems.length) % this.slashCommandItems.length;
		this.syncSlashCommandSelection(true);
	}

	private selectSlashCommand(command: ICleanSlateSlashCommandItem | undefined): void {
		if (!command) {
			return;
		}
		this.hideCommandPopup();
		if (command.kind === 'plan') {
			this.setValue('');
			this.options.onPlanModeCommand();
			this.focus();
			return;
		}
		this.setValue(`${command.id} `);
		this.focus();
	}

	private hideCommandPopup(): void {
		this.commandPopup.classList.remove('visible');
		dom.clearNode(this.commandPopup);
		this.slashCommandItems = [];
		this.selectedSlashCommandIndex = 0;
	}

	private isCommandPopupVisible(): boolean {
		return this.commandPopup.classList.contains('visible');
	}

	private formatSlashCommandLabel(command: string): string {
		const label = command.replace(/^\//, '').replace(/[-_]/g, ' ');
		return label.charAt(0).toUpperCase() + label.slice(1);
	}

	private getSlashCommandIcon(command: string): string {
		switch (command) {
			case '/fix':
				return 'codicon-tools';
			case '/explain':
				return 'codicon-comment-discussion';
			case '/test':
				return 'codicon-beaker';
			case '/rewrite':
				return 'codicon-edit';
			case '/doc':
				return 'codicon-book';
			case '/review':
				return 'codicon-bug';
			case '/optimize':
				return 'codicon-dashboard';
			case '/scaffold':
				return 'codicon-package';
			case '/migrate':
				return 'codicon-repo-push';
			default:
				return 'codicon-terminal';
		}
	}

	private handleFiles(files: FileList | null): void {
		if (!files) {
			return;
		}

		for (let index = 0; index < files.length; index++) {
			const file = files[index];
			if (file.type.startsWith('image/')) {
				const reader = new FileReader();
				reader.onload = (event) => {
					const result = event.target?.result as string;
					if (result) {
						this.options.onImageAdded(result);
					}
				};
				reader.readAsDataURL(file);
			}
		}
	}
}
