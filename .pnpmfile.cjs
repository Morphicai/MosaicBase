function readPackage(pkg, context) {
  // 修复一些已知的依赖问题
  if (pkg.name === '@mosaic-base/legacy-admin') {
    // 确保 React 版本兼容性
    pkg.peerDependencies = pkg.peerDependencies || {};
  }


  return pkg;
}

module.exports = {
  hooks: {
    readPackage
  }
};