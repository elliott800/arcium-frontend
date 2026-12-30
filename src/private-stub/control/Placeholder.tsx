'use client';
// What a private panel shows in a build without the private panels (a public clone, a fork, CI). The owner's site
// gets the real panels from the private backend at deploy (scripts/private-panels.mjs; see README "Private panels").
import { Page } from '@/ui/kit';

export default function Placeholder({ title }: { title: string }) {
  return (
    <Page title={title} intro="This panel is private. It is added to the owner's site at deploy and is not part of this repository.">
      <p className="m-muted">Nothing to show in this build.</p>
    </Page>
  );
}
