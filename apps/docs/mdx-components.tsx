import defaults from 'fumadocs-ui/mdx';
import type { MDXComponents } from 'mdx/types';
import type { ComponentProps } from 'react';
import { Callout } from '@/components/callout';
import { ChartPreview } from '@/components/chart-preview';

function Table(props: ComponentProps<'table'>) {
  return <div className="docs-table-scroll prose-no-margin" role="region" aria-label="Scrollable table" tabIndex={0}>
    <table {...props} />
  </div>;
}

export function getMDXComponents(components?: MDXComponents): MDXComponents {
  return { ...defaults, table: Table, Callout, ChartPreview, ...components };
}
export const useMDXComponents = getMDXComponents;
