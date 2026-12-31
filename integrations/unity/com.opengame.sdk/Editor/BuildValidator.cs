using System.IO;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;
using UnityEngine;

namespace OpenGame.Editor
{
    public sealed class BuildValidator : IPreprocessBuildWithReport
    {
        public int callbackOrder => 0;
        public void OnPreprocessBuild(BuildReport report)
        {
            if (report.summary.platform != BuildTarget.WebGL) return;
            if (PlayerSettings.WebGL.template != "PROJECT:OpenGame")
                throw new BuildFailedException("Select Tools > OpenGame > Install Web template before building.");
            BridgeCopy.RequiredNotice(Path.Combine(TemplateInstaller.PackageRoot, "WebGLTemplates~/OpenGame/opengame-bridge.js"), TemplateInstaller.PackageRoot);
            if (!PlayerSettings.WebGL.nameFilesAsHashes)
                Debug.LogWarning("OpenGame recommends Name Files As Hashes for immutable assets.");
            if (!PlayerSettings.WebGL.dataCaching)
                Debug.LogWarning("OpenGame recommends Data Caching. Browser privacy settings may still limit persistence.");
            // Gzip, Brotli, uncompressed, fallback and threaded builds are valid hosting variants.
            // They must not be rejected because they differ from the recommended preset.
        }
    }
}
