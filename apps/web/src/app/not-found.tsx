import { Button, ErrorState, Logo } from "@snapdine/ui";
import { SearchX } from "lucide-react";
import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="container flex h-16 items-center">
        <Link href="/" aria-label="SnapDine home">
          <Logo />
        </Link>
      </header>
      <main className="flex flex-1 items-center justify-center pb-16">
        <ErrorState
          tone="warning"
          icon={<SearchX />}
          title="We can't find that page"
          description="The link may be broken or the page may have moved. If you scanned a table QR code, ask a member of staff for a fresh one."
          action={
            <Button asChild>
              <Link href="/">Back to home</Link>
            </Button>
          }
        />
      </main>
    </div>
  );
}
