import type {} from '../contracts.d.ts';
import type { Shell } from '@mosaic-base/shell';

/** Compile the public name and business contract without importing an SDK implementation. */
export async function consumeNotes(shell: Shell) {
    const notes = await shell.getSdk('app.mosaic-notes.personal');
    const created = await notes.create({ title: 'Private note', body: 'Saved body' });
    const loaded = await notes.get(created.id);
    await notes.update(loaded.id, { title: loaded.title, body: loaded.body });
    await notes.remove(loaded.id);
    // @ts-expect-error Ownership is determined by the server, not a writable SDK field.
    await notes.create({ title: 'Invalid input', body: '', userId: 'other-user' });
}
