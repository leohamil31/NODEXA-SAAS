import Link from "next/link";

export default function NotFound() {
  return <main className="mx-auto max-w-md px-4 py-20"><h1 className="text-2xl">Página não encontrada</h1><p className="my-4 text-mute">O endereço pode ter mudado.</p><Link className="btn btn-pri" href="/inicio">Ir para o início</Link></main>;
}
