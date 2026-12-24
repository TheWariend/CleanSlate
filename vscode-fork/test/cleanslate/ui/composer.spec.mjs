import { test, expect, expectUsable } from './fixtures.mjs';

test.beforeEach(async ({ page }) => {
	await page.evaluate(async () => (await import('/qa/browser-fixtures.mjs')).mountComposer());
});

test('existing composer controls remain usable after model, mode and agent changes', async ({ page }) => {
	for (const selector of ['.model-dropdown', '.reasoning-dropdown', '.cleanSlate-edit-mode-chip', '.photo-button', '.cleanSlate-agent-dropdown', '.cleanSlate-send-button']) {
		await test.step(`usable ${selector}`, () => expectUsable(page.locator(selector)));
	}
	await page.locator('.model-dropdown').click();
	await page.locator('.reasoning-dropdown').click();
	await page.locator('.cleanSlate-edit-mode-chip').click();
	await page.locator('.cleanSlate-agent-dropdown').click();
	await expect.poll(() => page.evaluate(() => qa.events.map(e => e.name))).toEqual(['model', 'reasoning', 'editMode', 'agent']);
	await page.evaluate(() => { qa.composer.setExternalRuntime('External QA'); qa.composer.setExternalRuntime(undefined); qa.composer.updateModel('Restored QA Model', false, 'openai', 'qa'); qa.composer.updatePlanMode(true); });
	await expectUsable(page.locator('.reasoning-dropdown'));
	await expectUsable(page.locator('.cleanSlate-edit-mode-chip'));
	await expectUsable(page.locator('.cleanSlate-plan-mode-chip'));
	await page.locator('.cleanSlate-plan-mode-chip').click();
	await expect.poll(() => page.evaluate(() => qa.events.at(-1).name)).toBe('disablePlan');
});

test('send, multiline entry, stop and a subsequent turn keep separate actions', async ({ page }) => {
	const input = page.locator('textarea');
	await input.fill('First line');
	await input.press('Shift+Enter');
	await input.press('x');
	await expect(input).toHaveValue('First line\nx');
	await page.getByRole('button', { name: 'Send message', exact: true }).click();
	await page.evaluate(() => { qa.composer.setGenerating(true); qa.composer.setCommandApprovalPending(true); });
	await expect(input).toHaveAttribute('aria-readonly', 'true');
	await page.getByRole('button', { name: 'Stop generation', exact: true }).click();
	await page.evaluate(() => { qa.composer.setGenerating(false); qa.composer.setCommandApprovalPending(false); });
	await input.fill('Next turn');
	await input.press('Enter');
	await expect.poll(() => page.evaluate(() => qa.events.map(e => e.name))).toEqual(['submit', 'stop', 'submit']);
});

test('command approval supports session approval, rejection and re-entry', async ({ page }) => {
	const request = { id: 'command-1', command: 'npm run build', cwd: '/qa/workspace' };
	await page.evaluate(request => qa.command.update(request), request);
	await expectUsable(page.locator('.cleanSlate-command-approval-submit'));
	await page.locator('.cleanSlate-command-approval-option[data-choice="approveSession"]').click();
	await page.locator('.cleanSlate-command-approval-submit').click();
	await expect(page.locator('.cleanSlate-command-approval')).toBeHidden();
	await page.evaluate(request => qa.command.update({ ...request, id: 'command-2' }), request);
	await page.locator('textarea').press('Escape');
	await expect.poll(() => page.evaluate(() => qa.events.map(e => e.name))).toEqual(['approveSession', 'cancel']);
});

test('command approval explains itself and can save the answer for the project', async ({ page }) => {
	const request = { id: 'rule-1', command: 'npm test', cwd: '/qa/workspace', explanation: 'Runs code from this project.', suggestedRules: ['npm test'] };
	await page.evaluate(request => qa.command.update(request), request);
	await expect(page.locator('.cleanSlate-command-approval-explanation')).toHaveText(request.explanation);
	for (const choice of ['approveProject', 'blockProject']) { await expectUsable(page.locator(`[data-choice="${choice}"].cleanSlate-command-approval-option`)); }
	await page.locator('textarea').press('3');
	await page.locator('textarea').press('Enter');
	await page.evaluate(request => qa.command.update({ ...request, id: 'rule-2' }), request);
	await page.locator('.cleanSlate-command-approval-option[data-choice="blockProject"]').click();
	await page.locator('.cleanSlate-command-approval-submit').click();
	await expect.poll(() => page.evaluate(() => qa.events.map(e => [e.name, e.args[0]]))).toEqual([['remember', 'allow'], ['remember', 'block']]);

	// A command that no rule can describe offers only one-time answers.
	await page.evaluate(request => qa.command.update({ ...request, id: 'rule-3', suggestedRules: [] }), request);
	await expect(page.locator('.cleanSlate-command-approval-option[data-choice="approveProject"]')).toBeHidden();
	await expect(page.locator('.cleanSlate-command-approval-option[data-choice="blockProject"]')).toBeHidden();
});

test('approval modes offer full access and list removable project rules', async ({ page }) => {
	await page.evaluate(async () => { document.getElementById('fixture').replaceChildren(); await (await import('/qa/browser-fixtures.mjs')).mountApprovalModes(); });
	await page.locator('.cleanSlate-edit-mode-chip').click();
	await expect(page.locator('.edit-mode-option-label')).toHaveText(['Accept edits', 'Auto', 'Full access']);
	await expect(page.locator('.edit-mode-rule code')).toHaveText(['npm test', 'npm run lint *', 'git push']);
	const remove = page.getByRole('button', { name: 'Remove rule: block git push', exact: true });
	await expectUsable(remove);
	await remove.click();
	await expect(page.locator('.edit-mode-rule code')).toHaveText(['npm test', 'npm run lint *']);
	await page.locator('.edit-mode-option', { hasText: 'Full access' }).click();
	await expect(page.locator('.cleanSlate-edit-mode-overlay')).toHaveCount(0);
	await expect.poll(() => page.evaluate(() => qa.events.find(e => e.name === 'saveMode')?.args[0])).toBe('full');
	await page.locator('.cleanSlate-edit-mode-chip').click();
	await expect(page.locator('.edit-mode-option.selected .edit-mode-option-label')).toHaveText('Full access');
});

test('plan revision requires input and dismiss does not approve', async ({ page }) => {
	await page.evaluate(() => qa.plan.updateVisibility(true));
	await page.locator('.cleanSlate-plan-approval-option[data-choice="revise"]').click();
	await page.locator('.cleanSlate-plan-approval-submit').click();
	await expect(page.locator('.cleanSlate-plan-approval')).toBeVisible();
	await page.locator('textarea').fill('Keep the existing navigation');
	await page.locator('.cleanSlate-plan-approval-submit').click();
	await expect.poll(() => page.evaluate(() => qa.events.map(e => e.name))).toEqual(['planRevise']);
	await page.evaluate(() => qa.plan.updateVisibility(true));
	await page.locator('.cleanSlate-plan-approval-dismiss').click();
	await expect(page.locator('.cleanSlate-plan-approval')).toBeHidden();
	await expect(page.locator('textarea')).toBeFocused();
});

test('question choices, custom answers and cancellation preserve the composer', async ({ page }) => {
	await page.evaluate(() => qa.question.show({ question: 'Which route?', options: [{ label: 'Keep sidebar' }, { label: 'Use tabs' }], allowCustom: true }));
	await page.locator('textarea').press('ArrowDown');
	await expect(page.locator('.cleanSlate-planning-question-option.selected')).toContainText('Use tabs');
	const submission = await page.evaluate(() => qa.question.consumeSubmission());
	expect(submission.message).toContain('Selected option: Use tabs');
	await page.evaluate(() => qa.question.show({ question: 'Anything else?', options: [{ label: 'Continue' }], allowCustom: true }));
	await page.locator('.cleanSlate-planning-question-dismiss').click();
	await expect(page.locator('.cleanSlate-planning-question')).toBeHidden();
	await expect(page.locator('textarea')).toBeFocused();
});

test('pending edits keep accept and reject usable and clear after resolution', async ({ page }) => {
	await page.evaluate(() => qa.edits.render([{ uri: qa.uri.file('/qa/feature.ts'), added: 12, deleted: 3 }]));
	for (const name of ['Accept all', 'Reject all']) { await expectUsable(page.getByRole('button', { name, exact: true })); }
	await page.getByRole('button', { name: 'Accept all', exact: true }).click();
	await page.getByRole('button', { name: 'Reject all', exact: true }).click();
	await expect.poll(() => page.evaluate(() => qa.events.map(e => e.name))).toEqual(['acceptAll', 'rejectAll']);
	await page.evaluate(() => qa.edits.render([]));
	await expect(page.locator('.cleanSlate-global-status-container')).toBeHidden();
});

test('slash command discovery remains inside the viewport and keyboard dismisses it', async ({ page }) => {
	await page.locator('textarea').fill('/');
	await expect(page.locator('.cleanSlate-agent-popup')).toBeVisible();
	await expectUsable(page.locator('.cleanSlate-agent-popup-item').first());
	await page.locator('textarea').press('Escape');
	await expect(page.locator('.cleanSlate-agent-popup')).not.toHaveClass(/visible/);
	await expect(page.locator('.cleanSlate-agent-popup')).toHaveCSS('opacity', '0');
	await expect(page.locator('.cleanSlate-agent-popup')).toHaveCSS('pointer-events', 'none');
});

test('composer and approval appearance @visual', async ({ page }) => {
	await page.locator('textarea').fill('Keep existing features working while adding the next one.');
	await page.evaluate(() => qa.command.update({ id: 'visual', command: 'npm run build', cwd: '/qa/project' }));
	await expect(page.locator('.cleanSlate-chat-input-container')).toHaveScreenshot('composer-approval.png');
});


test('interaction picker explains modes and switches between Chat and Agent', async ({ page }) => {
	const picker = page.locator('.cleanSlate-interaction-mode');
	const trigger = picker.getByRole('button', { name: /^Interaction mode:/ });
	const menu = picker.getByRole('menu', { name: 'Interaction mode' });
	const chat = menu.getByRole('menuitemradio', { name: 'Chat', exact: true });
	const agent = menu.getByRole('menuitemradio', { name: 'Agent', exact: true });
	await expectUsable(trigger);
	await expect(menu).toBeHidden();
	await trigger.click();
	await expectUsable(chat);
	await expectUsable(agent);
	await expect(agent).toHaveAttribute('aria-checked', 'true');
	await expect(chat).toHaveAccessibleDescription('Ask questions and explore your project');
	await expect(agent).toHaveAccessibleDescription('Make changes and run commands');
	await chat.click();
	await expect(picker).toHaveAttribute('data-mode', 'chat');
	await expect(trigger).toHaveAccessibleName('Interaction mode: Chat');
	await expect(menu).toBeHidden();
	await expect(trigger).toBeFocused();
	await expect(page.locator('.cleanSlate-edit-mode-chip')).toBeHidden();
	await page.evaluate(() => qa.composer.updatePlanMode(true));
	await expect(page.locator('.cleanSlate-plan-mode-chip')).toBeHidden();
	await trigger.click();
	await expect(chat).toHaveAttribute('aria-checked', 'true');
	await agent.click();
	await expect(picker).toHaveAttribute('data-mode', 'agent');
	await expect(trigger).toHaveAccessibleName('Interaction mode: Agent');
	await expectUsable(page.locator('.cleanSlate-edit-mode-chip'));
	await expect.poll(() => page.evaluate(() => qa.events.filter(event => event.name === 'interactionMode').map(event => event.args[0]))).toEqual(['chat', 'agent']);
});

test('interaction picker locks during a reply and follows the native runtime', async ({ page }) => {
	const picker = page.locator('.cleanSlate-interaction-mode');
	const trigger = picker.getByRole('button', { name: /^Interaction mode:/ });
	const menu = picker.getByRole('menu', { name: 'Interaction mode' });
	await trigger.click();
	await page.evaluate(() => qa.composer.setGenerating(true));
	await expect(trigger).toBeDisabled();
	await expect(menu).toBeHidden();
	await page.evaluate(() => qa.composer.setGenerating(false));
	await expect(trigger).toBeEnabled();
	await trigger.click();
	await menu.getByRole('menuitemradio', { name: 'Chat', exact: true }).click();
	await expect(picker).toHaveAttribute('data-mode', 'chat');
	await trigger.click();
	await page.evaluate(() => qa.composer.setExternalRuntime('External QA'));
	await expect(picker).toBeHidden();
	await expect(menu).toBeHidden();
	await page.evaluate(() => qa.composer.setExternalRuntime(undefined));
	await expectUsable(trigger);
	await expect(trigger).toHaveAccessibleName('Interaction mode: Chat');
	await expect(page.locator('.cleanSlate-edit-mode-chip')).toBeHidden();
});

test('interaction picker restores its selection if saving the preference fails', async ({ page }) => {
	const picker = page.locator('.cleanSlate-interaction-mode');
	const trigger = picker.getByRole('button', { name: /^Interaction mode:/ });
	await page.evaluate(() => {
		qa.composer.options.onInteractionModeChange = () => new Promise((_, reject) => {
			qa.failModeChange = () => reject(new Error('Mode could not be saved.'));
		});
	});
	await trigger.click();
	await picker.getByRole('menuitemradio', { name: 'Chat', exact: true }).click();
	await expect(picker).toHaveAttribute('aria-busy', 'true');
	await expect(trigger).toBeDisabled();
	await page.evaluate(() => qa.failModeChange());
	await expect(trigger).toHaveAccessibleName('Interaction mode: Agent');
	await expect(trigger).toBeEnabled();
	await expect(trigger).toBeFocused();
	await expect(picker).toHaveAttribute('aria-invalid', 'true');
	await expect(picker.getByRole('status')).toHaveText('Mode could not be saved.');
	await expect(page.locator('.cleanSlate-edit-mode-chip')).toBeVisible();
});

test('interaction picker supports keyboard navigation, selection and dismissal', async ({ page }) => {
	const picker = page.locator('.cleanSlate-interaction-mode');
	const trigger = picker.getByRole('button', { name: /^Interaction mode:/ });
	const menu = picker.getByRole('menu', { name: 'Interaction mode' });
	const chat = menu.getByRole('menuitemradio', { name: 'Chat', exact: true });
	const agent = menu.getByRole('menuitemradio', { name: 'Agent', exact: true });
	await trigger.focus();
	await page.keyboard.press('ArrowDown');
	await expect(chat).toBeFocused();
	await page.keyboard.press('ArrowUp');
	await expect(agent).toBeFocused();
	await page.keyboard.press('Home');
	await expect(chat).toBeFocused();
	await page.keyboard.press('End');
	await expect(agent).toBeFocused();
	await page.keyboard.press('ArrowUp');
	await page.keyboard.press('Enter');
	await expect(trigger).toHaveAccessibleName('Interaction mode: Chat');
	await expect(trigger).toBeFocused();
	await page.keyboard.press('Space');
	await expect(chat).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(menu).toBeHidden();
	await expect(trigger).toBeFocused();
	await expect(trigger).toHaveAttribute('aria-expanded', 'false');
	await page.keyboard.press('Tab');
	await expect(page.getByRole('button', { name: 'Send message', exact: true })).toBeFocused();
	await trigger.click();
	await page.keyboard.press('Tab');
	await expect(menu).toBeHidden();
	await expect(page.getByRole('button', { name: 'Send message', exact: true })).toBeFocused();
});

test('interaction picker appearance @visual', async ({ page }) => {
	const picker = page.locator('.cleanSlate-interaction-mode');
	const trigger = picker.getByRole('button', { name: /^Interaction mode:/ });
	const menu = picker.getByRole('menu', { name: 'Interaction mode' });
	const send = page.getByRole('button', { name: 'Send message', exact: true });
	await expectUsable(trigger);
	await expectUsable(send);
	await trigger.click();
	// Measure the clip only after the 120ms opening animation settles; mid-animation
	// bounds shift the clip by a few pixels between runs.
	await menu.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)));
	const menuBounds = await menu.boundingBox();
	const pickerBounds = await picker.boundingBox();
	const sendBounds = await send.boundingBox();
	const x = Math.floor(menuBounds.x) - 12;
	const y = Math.floor(menuBounds.y) - 12;
	const right = Math.ceil(sendBounds.x + sendBounds.width) + 12;
	const bottom = Math.ceil(pickerBounds.y + pickerBounds.height) + 12;
	await expect(page).toHaveScreenshot('interaction-mode-picker.png', { clip: { x, y, width: right - x, height: bottom - y } });
});

test('interaction picker stays readable and dismisses outside without changing modes', async ({ page }) => {
	const picker = page.locator('.cleanSlate-interaction-mode');
	const trigger = picker.getByRole('button', { name: /^Interaction mode:/ });
	const menu = picker.getByRole('menu', { name: 'Interaction mode' });
	await page.evaluate(() => document.documentElement.style.setProperty('--vscode-font-family', 'initial'));
	for (const size of [12, 14, 16]) {
		await picker.evaluate((element, size) => { element.style.fontSize = `${size}px`; }, size);
		await expectUsable(trigger);
		await trigger.click();
		await expectUsable(menu.getByRole('menuitemradio', { name: 'Chat', exact: true }));
		await expectUsable(menu.getByRole('menuitemradio', { name: 'Agent', exact: true }));
		expect(await menu.locator('.interaction-mode-copy > span').evaluateAll(labels => labels.every(label => label.scrollWidth <= label.clientWidth))).toBe(true);
		await page.mouse.click(8, 8);
		await expect(menu).toBeHidden();
		await expect(trigger).toHaveAttribute('aria-expanded', 'false');
	}
	await trigger.click();
	await trigger.click();
	await expect(menu).toBeHidden();
	await expect(picker).toHaveAttribute('data-mode', 'agent');
	await expect.poll(() => page.evaluate(() => qa.events.filter(event => event.name === 'interactionMode'))).toEqual([]);
	await expectUsable(page.getByRole('button', { name: 'Send message', exact: true }));
});

test('messages typed during a run are queued, edited, sent now and removed without stopping it', async ({ page }) => {
	const input = page.getByPlaceholder('Ask anything');
	await page.evaluate(() => qa.composer.setGenerating(true));
	await expect(page.getByRole('button', { name: 'Queue message', exact: true })).toBeHidden();
	await input.fill('Also update the docs');
	await expectUsable(page.getByRole('button', { name: 'Queue message', exact: true }));
	await expectUsable(page.getByRole('button', { name: 'Stop generation', exact: true }));
	await page.evaluate(() => qa.question.show({ question: 'Which route?', options: [{ label: 'Use tabs' }] }));
	await expect(page.getByRole('button', { name: 'Queue message', exact: true })).toBeHidden();
	await page.evaluate(() => qa.question.clear());
	await expectUsable(page.getByRole('button', { name: 'Queue message', exact: true }));
	await input.press('Enter');
	await expect.poll(() => page.evaluate(() => qa.events.map(e => e.name))).toEqual(['submit']);
	// An image alone can be queued too.
	await input.fill('');
	await expect(page.getByRole('button', { name: 'Queue message', exact: true })).toBeHidden();
	await page.evaluate(() => qa.composer.renderImagePreviews(['data:image/gif;base64,R0lGODlhAQABAAAAACw=']));
	await page.getByRole('button', { name: 'Queue message', exact: true }).click();
	await expect.poll(() => page.evaluate(() => qa.events.map(e => e.name))).toEqual(['submit', 'submit']);
	await page.evaluate(() => qa.composer.renderImagePreviews([]));
	await expect(page.getByRole('button', { name: 'Queue message', exact: true })).toBeHidden();

	const messages = [{ id: 'a', text: 'Also update the docs', sending: false }, { id: 'b', text: `Then ${'run every test '.repeat(30)}`, sending: false }];
	await page.evaluate(messages => {
		globalThis.queueState = { sessionId: 'chat', messages, paused: false, canSendNow: true };
		qa.composer.updateQueuedMessages(queueState);
	}, messages);
	const rows = page.getByRole('listitem');
	await expect(rows).toHaveCount(2);
	for (const name of ['Send now', 'Edit queued message', 'Remove queued message']) {
		for (const row of await rows.all()) { await expectUsable(row.getByRole('button', { name, exact: true })); }
	}
	await rows.first().getByRole('button', { name: 'Send now' }).click();
	await rows.last().getByRole('button', { name: 'Remove queued message' }).click();
	await rows.first().getByRole('button', { name: 'Edit queued message' }).click();
	await expect.poll(() => page.evaluate(() => qa.events.slice(2).map(e => e.name))).toEqual(['sendNow', 'removeQueued', 'editQueued']);

	await page.evaluate(() => qa.composer.updateQueuedMessages({ ...queueState, editingId: 'a' }));
	const editor = page.getByRole('textbox', { name: 'Edit queued message' });
	await expect(editor).toBeFocused();
	await editor.fill('Update the README');
	// Progress from the run redraws the list and must keep the text being typed.
	await page.evaluate(() => qa.composer.updateQueuedMessages({ ...queueState, editingId: 'a', messages: queueState.messages.slice(0, 1) }));
	await expect(editor).toHaveValue('Update the README');
	await expect(editor).toBeFocused();
	// Editing another message hands over the text of the open one, so it is saved.
	await page.evaluate(() => qa.composer.updateQueuedMessages({ ...queueState, editingId: 'a' }));
	await rows.last().getByRole('button', { name: 'Edit queued message' }).click();
	await expect.poll(() => page.evaluate(() => qa.events.at(-1))).toEqual({ name: 'editQueued', args: ['chat', 'b', 'Update the README'] });
	await editor.press('Enter');
	await expect.poll(() => page.evaluate(() => qa.events.at(-1).name)).toBe('finishEdit');
	await page.evaluate(() => qa.composer.updateQueuedMessages({ ...queueState, paused: true }));
	await expect(page.getByText('Queued (paused)')).toBeVisible();
	await page.evaluate(() => qa.composer.updateQueuedMessages({ ...queueState, messages: [] }));
	await expect(page.getByRole('list', { name: 'Queued messages' })).toBeHidden();
});
