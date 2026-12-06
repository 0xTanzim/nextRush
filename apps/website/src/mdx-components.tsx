import {
    ApiDemo,
    ApiDemoRow,
    ArchitectChallenge,
    ArchitectQuestion,
    BenchmarkBars,
    BenchmarkCardGrid,
    BenchmarkDashboard,
    BenchmarkLegend,
    Challenge,
    ChallengeList,
    CheckpointItem,
    CompareGrid,
    CompareItem,
    DocHero,
    DocHeroPill,
    DocPageOutline,
    DocPrerequisiteGrid,
DocSectionEyebrow,
  DocStat,
  DocStatStrip,
  DocTableWrap,
  RecapCheckpoint,
  StageLabel,
  ActNav,
  Feature,
    FeatureGrid,
    FileTree,
    GraduationItem,
    HighlightGrid,
    HighlightItem,
    LearningGoal,
    LearningGoals,
    Mermaid,
    MentalModelFlow,
    Mistake,
    MistakeList,
    OpenInStackBlitz,
    CodeShowcase,
    Reveal,
    ScrollHighlight,
    PackageCard,
    PackageGrid,
    PackageInstall,
    PackagesAZTable,
    ScaffoldCommand,
    PackageSection,
    RuntimeSupport,
    TutorialChapter,
    TutorialCheckpoint,
    TutorialGraduation,
    TutorialPipeline,
    TutorialProgress,
    TypeTable,
    WhatChanged,
    WhyItWorks,
    WhyItem,
    WizardFlow,
    WizardStep,
    SetupTimeline,
    SetupStep,
    PrimaryCTA,
    GuideAccordion,
    StepTracker,
} from '@/components/mdx';
import { Step, Steps } from 'fumadocs-ui/components/steps';
import { Tab, Tabs } from 'fumadocs-ui/components/tabs';
import defaultMdxComponents from 'fumadocs-ui/mdx';
import type { MDXComponents } from 'mdx/types';

const customComponents = {

  Tabs,
  Tab,

  Steps,
  Step,

  PackageInstall,

  ScaffoldCommand,

  WizardFlow,
  WizardStep,

  SetupTimeline,
  SetupStep,

  PrimaryCTA,

  GuideAccordion,

  StepTracker,

  PackageCard,
  PackageGrid,
  PackageSection,

  PackagesAZTable,

  Feature,
  FeatureGrid,

  FileTree,

  TypeTable,

  RuntimeSupport,

  Mermaid,

  MentalModelFlow,

  OpenInStackBlitz,
  CodeShowcase,

  Reveal,

  ScrollHighlight,

  BenchmarkBars,
  BenchmarkCardGrid,
  BenchmarkDashboard,
  BenchmarkLegend,
  DocHero,
  DocHeroPill,
  DocStatStrip,
  DocStat,
  DocPageOutline,
  DocPrerequisiteGrid,
  DocSectionEyebrow,
  CompareGrid,
  CompareItem,
  HighlightGrid,
  HighlightItem,
  DocTableWrap,
  StageLabel,
  RecapCheckpoint,
  ActNav,

  TutorialProgress,
  TutorialChapter,
  TutorialPipeline,
  ApiDemo,
  ApiDemoRow,
  LearningGoals,
  LearningGoal,
  WhatChanged,
  WhyItWorks,
  WhyItem,
  TutorialCheckpoint,
  CheckpointItem,
  TutorialGraduation,
  GraduationItem,
  ArchitectChallenge,
  ArchitectQuestion,
  ChallengeList,
  Challenge,
  MistakeList,
  Mistake,
};

export function getMDXComponents(components?: MDXComponents): MDXComponents {
  return {
    ...defaultMdxComponents,
    ...customComponents,
    ...components,
  };
}
