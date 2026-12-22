type Image = { url: string; mimeType: string; name: string };
type PublicValue = string | number | boolean | { kind: "richText"; html: string } | { kind: "gallery"; images: Image[] };

/** Render the authorized, server-cleaned public projection. */
export function ContentPresentation({ value, yes, no }: { value: PublicValue; yes: string; no: string }) {
    if (typeof value === "boolean") return value ? yes : no;
    if (typeof value !== "object") return value;
    if (value.kind === "richText") return <div className="rich-text-content" dangerouslySetInnerHTML={{ __html: value.html }} />;
    return <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {value.images.map((image, index) => <li key={index}>
            <img src={image.url} alt={image.name} loading="lazy" className="aspect-square w-full rounded-md border object-contain" />
        </li>)}
    </ul>;
}
