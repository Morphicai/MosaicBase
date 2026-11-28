import { defineSdk } from '@mosaic-base/app-runtime';

/** Business SDK: the factory receives transport from the selected Shell. */
export function createSdk({ http, options }) {
    if (!http) throw new Error("app.mosaic-notes.personal requires platform.http");
    const scope = options?.scope;
    if (!/^[a-z][a-z0-9-]{0,43}$/.test(scope || "")) throw new Error("Notes scope is required");
    const path = `/${scope}/mine`;
    return {
        list: async () => (await http.get(path)).items,
        get: async id => (await http.get(`${path}/${encodeURIComponent(id)}`)).item,
        create: async note => (await http.post(path, note)).item,
        update: async (id, note) => (await http.put(`${path}/${encodeURIComponent(id)}`, note)).item,
        remove: async id => { await http.delete(`${path}/${encodeURIComponent(id)}`); },
    };
}
export default defineSdk(createSdk);
