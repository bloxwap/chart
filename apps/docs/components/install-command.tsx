'use client';

import { Tabs } from '@bloxwap/hig/react/navigation';
import { CopyButton } from './copy-button';

const managers = [
  { name: 'bun', command: 'bun add @bloxwap/chart' },
  { name: 'npm', command: 'npm install @bloxwap/chart' },
  { name: 'pnpm', command: 'pnpm add @bloxwap/chart' },
  { name: 'yarn', command: 'yarn add @bloxwap/chart' },
];

/** HIG Tabs own selection and keyboard behavior; each command keeps its own copy status. */
export function InstallCommand() {
  return <div className="package-install">
    <Tabs
      label="Package manager"
      defaultValue="bun"
      items={managers.map(({ name, command }) => ({
        value: name,
        label: name,
        content: <div className="install-command">
          <span className="install-prompt" aria-hidden="true">$</span>
          <code>{command}</code>
          <CopyButton text={command} label="Copy install command" subject="command" />
        </div>,
      }))}
    />
    <p className="install-platforms">Bun · Node.js · Browsers · Workers</p>
  </div>;
}
