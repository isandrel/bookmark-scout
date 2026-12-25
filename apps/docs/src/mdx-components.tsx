import { Accordion, Accordions } from "fumadocs-ui/components/accordion";
import { Step, Steps } from "fumadocs-ui/components/steps";
import { Tab, Tabs } from "fumadocs-ui/components/tabs";
import defaultMdxComponents from "fumadocs-ui/mdx";
import type { MDXComponents } from "mdx/types";
import type { ComponentType } from "react";
import { StartHere } from "@/components/home/start-here";
import { AddressBarKeyword } from "@/components/mdx/address-bar-keyword";
import { Languages } from "@/components/mdx/languages";
import {
  Contact,
  License,
  PrivacyEffectiveDate,
  ReleaseLink,
  RepoLink,
  SiteLink,
  StoreAvailability,
  StoreListing,
} from "@/components/mdx/links";
import { ProviderAddress } from "@/components/mdx/provider-address";
import { Screenshot } from "@/components/mdx/screenshot";
import { SettingDefault, SettingMax } from "@/components/mdx/setting-default";
import { Shortcut } from "@/components/mdx/shortcut";

export function getMDXComponents(components?: MDXComponents): MDXComponents {
  return {
    ...defaultMdxComponents,
    Accordion,
    Accordions,
    Step,
    Steps,
    Tab,
    Tabs,
    AddressBarKeyword,
    Contact,
    Languages,
    License,
    PrivacyEffectiveDate,
    ProviderAddress,
    ReleaseLink,
    RepoLink,
    Screenshot,
    SettingDefault,
    SettingMax,
    Shortcut,
    SiteLink,
    StartHere,
    StoreAvailability,
    StoreListing,
    ...components,
  };
}

/** `Component` with its `locale` prop fixed, so MDX never has to pass it. */
function withLocale<Props extends { locale?: string }>(
  Component: ComponentType<Props>,
  locale: string,
) {
  return function Localized(props: Omit<Props, "locale">) {
    return <Component {...(props as Props)} locale={locale} />;
  };
}

/**
 * The MDX components that write text or link to the website, bound to the page's language.
 * A new component with a `locale` prop goes here as well as in `getMDXComponents`.
 */
export function localizedMdxComponents(locale: string): MDXComponents {
  return {
    Languages: withLocale(Languages, locale),
    PrivacyEffectiveDate: withLocale(PrivacyEffectiveDate, locale),
    ReleaseLink: withLocale(ReleaseLink, locale),
    Screenshot: withLocale(Screenshot, locale),
    SettingDefault: withLocale(SettingDefault, locale),
    SettingMax: withLocale(SettingMax, locale),
    Shortcut: withLocale(Shortcut, locale),
    SiteLink: withLocale(SiteLink, locale),
    StartHere: withLocale(StartHere, locale),
    StoreAvailability: withLocale(StoreAvailability, locale),
    StoreListing: withLocale(StoreListing, locale),
  };
}
