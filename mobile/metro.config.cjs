const path = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
// Shared validation contracts live outside the native project's directory.
config.watchFolders = [...new Set([...config.watchFolders, path.resolve(__dirname, '../shared')])]
config.resolver.nodeModulesPaths = [...new Set([path.resolve(__dirname, 'node_modules'), ...config.resolver.nodeModulesPaths])]

module.exports = config
