/*---------------------------------------------------------------------------------------------
 *  Copyright (c) CleanSlate. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'assert';
import { CleanSlateMessageSubmitController } from '../../browser/chat/viewModel/cleanSlateMessageSubmitController.js';
import type { ICleanSlateBrowserAnnotation } from '../../browser/core/cleanSlateBrowserAutomationService.js';

suite('CleanSlateMessageSubmitController', () => {
	test('uses and clears annotations from the originating Agent Manager session', async () => {
		let activeSessionId = 'session-a';
		const sessionSurface = 'agentManager:session-a' as const;
		const listedSurfaces: string[] = [];
		const clearedSurfaces: string[] = [];
		let submittedInput = '';
		let completeSend!: () => void;
		const sendCompletion = new Promise<void>(resolve => completeSend = resolve);
		const annotation: ICleanSlateBrowserAnnotation = {
			id: 'annotation-1',
			url: 'https://example.com/reference',
			title: 'Reference',
			text: 'Use this layout',
			tagName: 'section',
			label: 'Example section',
			selector: '#example',
			elementText: 'Example',
			pageX: 10,
			pageY: 20,
			x: 10,
			y: 20,
			width: 100,
			height: 50,
			createdAt: 1
		};

		const sidebarViewModel = {
			answerExternalQuestion: () => false,
			getActiveSessionId: () => activeSessionId,
			hasPendingCommandApproval: () => false,
			getIsGenerating: () => false,
			getPendingSelectionReferences: () => [],
			getPendingImages: () => [],
			clearPendingImages: () => undefined,
			clearPendingSelectionReferences: () => undefined,
			recordTranscriptMessage: () => undefined,
			sendMessage: (input: string) => {
				submittedInput = input;
				return sendCompletion;
			}
		};
		const browserAutomationService = {
			listCachedAnnotations: (surface: string) => {
				listedSurfaces.push(surface);
				return surface === sessionSurface ? [annotation] : [];
			},
			clearAnnotations: async (surface: string) => {
				clearedSurfaces.push(surface);
				return {};
			}
		};
		let suppressionCleared = false;
		const composerView = {
			getValue: () => 'Use the attached reference',
			clearValue: () => undefined,
			suppressAnnotationReferences: () => undefined,
			clearAnnotationSuppression: () => { suppressionCleared = true; },
			setGenerating: () => undefined
		};
		const renderer = {
			addMessage: () => undefined
		};
		const controller = new CleanSlateMessageSubmitController(
			sidebarViewModel as any,
			browserAutomationService as any,
			{
				getComposerView: () => composerView as any,
				getRenderer: () => renderer as any,
				onBeforeSend: () => undefined,
				onUpdateTitle: () => undefined,
				onAnnotationsChanged: () => undefined
			},
			() => `agentManager:${activeSessionId}`
		);

		await controller.send();
		assert.strictEqual(listedSurfaces[0], sessionSurface);
		assert.ok(submittedInput.includes('provenance="external_reference"'));

		activeSessionId = 'session-b';
		completeSend();
		await sendCompletion;
		await new Promise(resolve => setTimeout(resolve, 0));

		assert.deepStrictEqual(clearedSurfaces, [sessionSurface]);
		assert.strictEqual(suppressionCleared, true);
		assert.strictEqual(listedSurfaces.at(-1), 'agentManager:session-b');
	});

	test('Enter during a run queues the message and never stops the agent', async () => {
		const queued: any[] = [];
		const cleared: string[] = [];
		let value = 'Also update the docs';
		const sidebarViewModel = {
			answerExternalQuestion: () => false,
			getActiveSessionId: () => 'session',
			hasPendingCommandApproval: () => false,
			getIsGenerating: () => true,
			getPendingSelectionReferences: () => [],
			getPendingImages: () => ['data:image/png;base64,AA=='],
			clearPendingImages: () => cleared.push('images'),
			clearPendingSelectionReferences: () => cleared.push('selections'),
			queueMessage: (content: any) => queued.push(content),
			abortGeneration: () => assert.fail('Enter must not stop the agent'),
			sendMessage: () => assert.fail('The message must wait')
		};
		const controller = new CleanSlateMessageSubmitController(
			sidebarViewModel as any,
			{ listCachedAnnotations: () => [] } as any,
			{
				getComposerView: () => ({ getValue: () => value, clearValue: () => { value = ''; } }) as any,
				getRenderer: () => ({}) as any,
				onBeforeSend: () => undefined,
				onUpdateTitle: () => undefined,
				onAnnotationsChanged: () => undefined
			}
		);
		await controller.send();
		assert.strictEqual(value, '');
		assert.strictEqual(queued.length, 1);
		assert.deepStrictEqual(cleared, ['images', 'selections']);
		assert.strictEqual(queued[0].text, 'Also update the docs');
		assert.deepStrictEqual(queued[0].images, ['data:image/png;base64,AA==']);
		assert.deepStrictEqual(queued[0].present('Edited'), { content: 'Edited' });
	});

	test('an empty Enter during a run does nothing', async () => {
		const sidebarViewModel = {
			answerExternalQuestion: () => false,
			getActiveSessionId: () => 'session',
			hasPendingCommandApproval: () => false,
			getIsGenerating: () => true,
			getPendingSelectionReferences: () => [],
			getPendingImages: () => [],
			queueMessage: () => assert.fail('Nothing to queue'),
			abortGeneration: () => assert.fail('Enter must not stop the agent')
		};
		const controller = new CleanSlateMessageSubmitController(
			sidebarViewModel as any,
			{ listCachedAnnotations: () => [] } as any,
			{ getComposerView: () => ({ getValue: () => '' }) as any } as any
		);
		await controller.send();
	});
});
