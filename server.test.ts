import { createFakePluginHost, makePluginAgentConfigurationContext } from "@get-bb/plugin-sdk/testing";
import { describe, expect, it } from "vitest";
import {
  AGENT_INSTRUCTIONS,
  AGENT_INSTRUCTIONS_WEB_OFF,
  CODE_WORK_INSTRUCTIONS,
  COMPACT_AGENT_INSTRUCTIONS,
  COMPACT_AGENT_INSTRUCTIONS_WEB_OFF,
  COMPACT_REFERENCE,
  MINIMAL_AGENT_INSTRUCTIONS,
  MINIMAL_AGENT_INSTRUCTIONS_WEB_OFF,
  UI_REFERENCE,
  UI_REFERENCE_MORE,
} from "./instructions";
import plugin from "./server";

describe("the plugin's settings", () => {
  it("lists Animations, Web lookups, Keep unanswered actions, and UI instructions mode (compact default)", async () => {
    const host = createFakePluginHost({ pluginId: "genui" });
    await plugin(host.bb);
    expect(host.harness.registrations.settingsDescriptors).toMatchObject({
      keepUnansweredActions: { type: "boolean", label: "Keep unanswered actions available", default: false },
      animations: { type: "boolean", label: "Animations", default: true },
      instructionMode: {
        type: "select",
        label: "UI instructions mode",
        options: ["compact", "minimal", "full", "off"],
        default: "compact",
      },
      webLookups: { type: "boolean", label: "Web lookups", default: true },
    });
    await host.harness.lifecycle.dispose();
  });

  it("allows up to 12 components in a single ui_examples call", async () => {
    const host = createFakePluginHost({ pluginId: "genui" });
    await plugin(host.bb);
    const tool = host.harness.registrations.agentTools.find((t) => t.name === "ui_examples");
    expect(tool).toBeDefined();
    const twelve = ["Card", "Row", "Table", "Chart", "Map", "Timeline", "Steps", "Board", "Pipeline", "Findings", "Logs", "Tests"];
    expect(tool!.parse({ components: twelve }).ok).toBe(true);
    expect(tool!.parse({ components: [...twelve, "Diff"] }).ok).toBe(false);
    await host.harness.lifecycle.dispose();
  });
});

describe("instructionMode behavior", () => {
  it.each([
    [true, COMPACT_AGENT_INSTRUCTIONS],
    [false, COMPACT_AGENT_INSTRUCTIONS_WEB_OFF],
  ])("injects compact UI instructions by default (webLookups=%s)", async (webLookups, expectedRules) => {
    const { bb, harness } = createFakePluginHost({
      pluginId: "genui",
      agentSkillIds: ["ui"],
      settings: { webLookups, instructionMode: "compact" },
    });
    await plugin(bb);
    const context = makePluginAgentConfigurationContext({
      thread: { id: "thr_compact", parentThreadId: null },
      origin: { kind: null, pluginId: null },
    });
    const config = await harness.behavior.resolveAgentConfiguration(context);
    expect(config.tools.map((tool) => tool.name)).toEqual(["check_ui", "ui_examples"]);
    expect(config.skills).toEqual([]);
    expect(config.instructions).toBe(expectedRules);
    expect(harness.registrations.instructionProvider?.({ threadId: "thr_compact", projectId: context.project.id })).toBe(
      COMPACT_REFERENCE,
    );
    await harness.lifecycle.dispose();
  });

  it.each([
    [true, MINIMAL_AGENT_INSTRUCTIONS],
    [false, MINIMAL_AGENT_INSTRUCTIONS_WEB_OFF],
  ])("injects minimal UI instructions with no contributed reference (webLookups=%s)", async (webLookups, expectedRules) => {
    const { bb, harness } = createFakePluginHost({
      pluginId: "genui",
      agentSkillIds: ["ui"],
      settings: { webLookups, instructionMode: "minimal" },
    });
    await plugin(bb);
    const context = makePluginAgentConfigurationContext({
      thread: { id: "thr_minimal", parentThreadId: null },
      origin: { kind: null, pluginId: null },
    });
    const config = await harness.behavior.resolveAgentConfiguration(context);
    expect(config.tools.map((tool) => tool.name)).toEqual(["check_ui", "ui_examples"]);
    expect(config.skills).toEqual([]);
    expect(config.instructions).toBe(expectedRules);
    expect(harness.registrations.instructionProvider?.({ threadId: "thr_minimal", projectId: context.project.id })).toBeNull();
    await harness.lifecycle.dispose();
  });

  it.each([
    [true, AGENT_INSTRUCTIONS],
    [false, AGENT_INSTRUCTIONS_WEB_OFF],
  ])("injects full UI instructions when instructionMode is full (webLookups=%s)", async (webLookups, expectedRules) => {
    const { bb, harness } = createFakePluginHost({
      pluginId: "genui",
      agentSkillIds: ["ui"],
      settings: { webLookups, instructionMode: "full" },
    });
    await plugin(bb);
    const context = makePluginAgentConfigurationContext({
      thread: { id: "thr_person", parentThreadId: null },
      origin: { kind: null, pluginId: null },
    });
    const config = await harness.behavior.resolveAgentConfiguration(context);
    expect(config.tools.map((tool) => tool.name)).toEqual(["check_ui", "ui_examples"]);
    expect(config.skills).toEqual([]);
    expect(config.instructions).toBe(expectedRules);
    expect(harness.registrations.instructionProvider?.({ threadId: "thr_person", projectId: context.project.id })).toBe(
      `${UI_REFERENCE}\n\n${UI_REFERENCE_MORE}\n\n${CODE_WORK_INSTRUCTIONS}`,
    );
    for (const tool of harness.registrations.agentTools) {
      expect(tool.instructions).toBeNull();
    }
    await harness.lifecycle.dispose();
  });

  it.each([true, false])("injects no instructions and exposes /ui skill when instructionMode is off (webLookups=%s)", async (webLookups) => {
    const { bb, harness } = createFakePluginHost({
      pluginId: "genui",
      agentSkillIds: ["ui"],
      settings: { webLookups, instructionMode: "off" },
    });
    await plugin(bb);
    const context = makePluginAgentConfigurationContext({
      thread: { id: "thr_optin", parentThreadId: null },
      origin: { kind: null, pluginId: null },
    });
    const config = await harness.behavior.resolveAgentConfiguration(context);
    expect(config.tools.map((tool) => tool.name)).toEqual(["check_ui", "ui_examples"]);
    expect(config.skills).toEqual(["ui"]);
    expect(config.instructions).toBeNull();
    expect(harness.registrations.instructionProvider?.({ threadId: "thr_optin", projectId: context.project.id })).toBeNull();
    await harness.lifecycle.dispose();
  });

  it("keeps UI tools, skills, and instructions out of background agent sessions", async () => {
    const { bb, harness } = createFakePluginHost({
      pluginId: "genui",
      agentSkillIds: ["ui"],
      settings: { instructionMode: "compact" },
    });
    await plugin(bb);
    const context = makePluginAgentConfigurationContext({
      thread: { id: "thr_bg", parentThreadId: "parent" },
      origin: { kind: "fork", pluginId: "automations" },
    });
    const config = await harness.behavior.resolveAgentConfiguration(context);
    expect(config.tools).toEqual([]);
    expect(config.skills).toEqual([]);
    expect(config.instructions).toBeNull();
    expect(harness.registrations.instructionProvider?.({ threadId: "thr_bg", projectId: context.project.id })).toBeNull();
    await harness.lifecycle.dispose();
  });

  it("applies live changes across compact, minimal, full, and off modes", async () => {
    const { bb, harness } = createFakePluginHost({
      pluginId: "genui",
      agentSkillIds: ["ui"],
      settings: { instructionMode: "compact" },
    });
    await plugin(bb);
    const context = makePluginAgentConfigurationContext({
      thread: { id: "thr_toggle", parentThreadId: null },
      origin: { kind: null, pluginId: null },
    });

    const compact = await harness.behavior.resolveAgentConfiguration(context);
    expect(compact.instructions).toBe(COMPACT_AGENT_INSTRUCTIONS);
    expect(harness.registrations.instructionProvider?.({ threadId: "thr_toggle", projectId: context.project.id })).toBe(COMPACT_REFERENCE);

    await harness.behavior.setSettings({ instructionMode: "minimal" });
    const minimal = await harness.behavior.resolveAgentConfiguration(context);
    expect(minimal.instructions).toBe(MINIMAL_AGENT_INSTRUCTIONS);
    expect(harness.registrations.instructionProvider?.({ threadId: "thr_toggle", projectId: context.project.id })).toBeNull();

    await harness.behavior.setSettings({ instructionMode: "off" });
    const off = await harness.behavior.resolveAgentConfiguration(context);
    expect(off.instructions).toBeNull();
    expect(off.skills).toEqual(["ui"]);
    expect(harness.registrations.instructionProvider?.({ threadId: "thr_toggle", projectId: context.project.id })).toBeNull();

    await harness.behavior.setSettings({ instructionMode: "full" });
    const full = await harness.behavior.resolveAgentConfiguration(context);
    expect(full.instructions).toBe(AGENT_INSTRUCTIONS);
    expect(full.skills).toEqual([]);
    expect(harness.registrations.instructionProvider?.({ threadId: "thr_toggle", projectId: context.project.id })).toContain(UI_REFERENCE);

    await harness.lifecycle.dispose();
  });
});
