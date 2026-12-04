import { SOURCE_LANGUAGES, TARGET_LANGUAGES } from "@tarjem/shared";

export default function Home() {
  return (
    <main className="mx-auto max-w-2xl p-8">
      <h1 className="text-3xl font-bold">ترجم</h1>
      <p className="mt-2 text-neutral-400">مترجم المانهوا بالذكاء الاصطناعي</p>
      <p className="mt-6 text-sm text-neutral-500">
        من: {SOURCE_LANGUAGES.join(" · ")} ← إلى: {TARGET_LANGUAGES.join(" · ")}
      </p>
    </main>
  );
}
