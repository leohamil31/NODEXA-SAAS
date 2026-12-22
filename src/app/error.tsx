"use client";
export default function ErrorPage({ reset }: { reset: () => void }) {
  return <main className="mx-auto max-w-md px-4 py-20"><h1 className="text-2xl">Esta tela não abriu</h1><p className="my-4 text-mute">Tente de novo. Se continuar, fale com o suporte.</p><button className="btn btn-pri" onClick={reset}>Tentar de novo</button></main>;
}
