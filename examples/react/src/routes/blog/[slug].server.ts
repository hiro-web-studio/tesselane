// このファイルはSSGビルド時のみ実行する。
// Reactページ側からimportしないこと。

export async function generateStaticParams() {
  return [
    { slug: "hello-world" },
    { slug: "my-article" },
  ];
}
