import { describe, expect, it } from "vitest";
import { resolveRSSHubUrl } from "./rsshub";

const instance = "https://rsshub.example.invalid";
const channel32 = "s" + "a".repeat(31);

describe("Telegram RSSHub channel URLs", () => {
  it.each([
    ["https://t.me/sample_channel", "sample_channel"],
    ["https://t.me/streamnews/", "streamnews"],
    ["https://t.me/ssample", "ssample"],
    ["https://t.me/s1234", "s1234"],
    [`https://t.me/${channel32}`, channel32],
    ["https://t.me/channel_123", "channel_123"],
    ["https://t.me/s/sample_channel", "sample_channel"],
    ["https://t.me/s/streamnews/", "streamnews"],
    ["http://t.me/s/s1234/", "s1234"],
    [`https://t.me/s/${channel32}`, channel32],
  ])("preserves the full username in %s", (url, channel) => {
    expect(resolveRSSHubUrl(url, instance + "/")).toEqual({
      rsshubUrl: `${instance}/telegram/channel/${channel}`,
      service: "Telegram Channel",
    });
  });

  it.each([
    "https://t.me//sample_channel",
    "https://t.me/s//sample_channel",
    `https://t.me/${channel32}a`,
    `https://t.me/s/${channel32}a`,
    "https://t.me/s123",
    "https://t.me/s/s123",
    "https://t.me/s/",
    "https://t.me/channel_123/42",
    "https://t.me/s/channel_123/42",
    "https://t.me/+sample_channel",
    "https://t.me/joinchat/sample_channel",
    "https://t.me/channel_123?preview=true",
    "https://example.invalid/channel_123",
  ])("does not treat unsupported path %s as a channel URL", (url) => {
    expect(resolveRSSHubUrl(url, instance)).toBeNull();
  });
});
