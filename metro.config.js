const { getDefaultConfig } = require("expo/metro-config");
const path = require("path");

const config = getDefaultConfig(__dirname);

// Exclude .local/ from Metro's file watcher. The platform writes ephemeral
// files into .local/state/workflow-logs/ while the server starts; Metro's
// FallbackWatcher tries to watch those paths and crashes with ENOENT when
// the files are deleted moments later.
const localDir = path.resolve(__dirname, ".local");
const escapedLocalDir = localDir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

config.resolver = config.resolver || {};
config.resolver.blockList = [
  new RegExp(`^${escapedLocalDir}[/\\\\].*`),
];

module.exports = config;
