"use client";

import { Button } from "@snapdine/ui";
import { Printer } from "lucide-react";

export function PrintButton() {
  return (
    <Button variant="outline" onClick={() => window.print()}>
      <Printer /> Print
    </Button>
  );
}
