import type {} from '@mosaic-base/shell/contracts';
export interface PersonalNote {
    id: number;
    title: string;
    body: string;
    createdAt: string;
    updatedAt: string;
}
export interface PersonalNotesSdk {
    list(): Promise<PersonalNote[]>;
    get(id: number | string): Promise<PersonalNote>;
    create(note: Pick<PersonalNote, 'title' | 'body'>): Promise<PersonalNote>;
    update(id: number | string, note: Pick<PersonalNote, 'title' | 'body'>): Promise<PersonalNote>;
    remove(id: number | string): Promise<void>;
}
declare module '@mosaic-base/shell/contracts' {
    interface SdkRegistry { 'app.mosaic-notes.personal': PersonalNotesSdk }
}
