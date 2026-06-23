// Shared round-type display metadata (icon + friendly label).
import type { ComponentType, SVGProps } from "react";

import {
  CodeIcon,
  FileIcon,
  LayersIcon,
  NetworkIcon,
  StopwatchIcon,
  UsersIcon,
} from "./icons";

export const ROUND_ICON: Record<string, ComponentType<SVGProps<SVGSVGElement>>> = {
  oa: StopwatchIcon,
  dsa: CodeIcon,
  system_design: NetworkIcon,
  machine_coding: LayersIcon,
  technical_resume: FileIcon,
  behavioral: UsersIcon,
  hiring_manager: UsersIcon,
  hr: UsersIcon,
};

export const TYPE_LABEL: Record<string, string> = {
  oa: "Online Assessment",
  dsa: "Live Coding",
  system_design: "System Design",
  machine_coding: "Machine Coding",
  technical_resume: "Technical + Resume",
  behavioral: "Behavioral",
  hiring_manager: "Hiring Manager",
  hr: "HR",
};
