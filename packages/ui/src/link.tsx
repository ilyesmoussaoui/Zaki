import { createContext, use, type ComponentProps, type ComponentType, type ReactNode } from 'react';

export type LinkProps = Omit<ComponentProps<'a'>, 'href'> & { href: string };

const PlainLink = (props: LinkProps) => <a {...props} />;
const LinkContext = createContext<ComponentType<LinkProps>>(PlainLink);

/** Lets components render links without knowing which router the application uses. */
export const LinkProvider = ({
  component,
  children,
}: {
  component: ComponentType<LinkProps>;
  children: ReactNode;
}) => <LinkContext value={component}>{children}</LinkContext>;

export function Link(props: LinkProps) {
  const Component = use(LinkContext);
  return <Component {...props} />;
}

export const textLink = 'text-carbon underline underline-offset-3 hover:text-carbon-deep';
