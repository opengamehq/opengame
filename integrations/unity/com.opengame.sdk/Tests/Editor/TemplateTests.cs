using System.IO;
using NUnit.Framework;
using OpenGame.Editor;

namespace OpenGame.Tests
{
    public sealed class TemplateTests
    {
        private static string PackagePage => File.ReadAllText(Path.Combine(TemplateInstaller.PackageRoot, "WebGLTemplates~/OpenGame/index.html"));

        [Test] public void AnInstalledPageIsNotAnEditWhateverItsLineEndings()
        {
            var installed = TemplateInstaller.Stamp(PackagePage);
            Assert.That(TemplateInstaller.IsEdited(installed), Is.False);
            Assert.That(TemplateInstaller.IsEdited(installed.Replace("\n", "\r\n")), Is.False, "a checkout with CRLF line endings is the same page");
            Assert.That(TemplateInstaller.IsEdited(TemplateInstaller.Stamp("<p>no newline</p>")), Is.False);
        }

        [Test] public void AChangedPageIsAnEditWhereverTheChangeIs()
        {
            var installed = TemplateInstaller.Stamp(PackagePage);
            Assert.That(TemplateInstaller.IsEdited(installed.Replace("Loading…", "Warming up…")), Is.True);
            Assert.That(TemplateInstaller.IsEdited(installed + "<script>patch()</script>\n"), Is.True, "text after the stamp");
            Assert.That(TemplateInstaller.IsEdited(installed.Replace("sha256:", "sha256:0")), Is.True, "a damaged stamp");
            Assert.That(TemplateInstaller.IsEdited("<!doctype html><p>mine</p>\n"), Is.True, "no stamp and not a shipped page");
        }

        // Package 0.1.0 installed its page with no stamp. An unchanged one is upgraded; this is
        // its first line and its Fullscreen button, so a mismatch here means the hash in
        // UnstampedReleases no longer describes what that release wrote.
        [Test] public void TheUnstampedReleasePageIsUpgradedAndNotKept()
        {
            const string release = "<!doctype html>\n<html lang=\"en\">\n<head>\n  <meta charset=\"utf-8\">\n  <meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n  <title>{{{ PRODUCT_NAME }}}</title>\n  <style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#171717}canvas{display:block;width:100%;height:100%}#status{position:absolute;inset:0;display:grid;place-items:center;color:white;font:16px system-ui;pointer-events:none}#fullscreen{position:absolute;right:12px;bottom:12px}</style>\n</head>\n<body>\n  <canvas id=\"unity-canvas\" tabindex=\"0\" aria-label=\"{{{ PRODUCT_NAME }}}\"></canvas>\n  <div id=\"status\" role=\"status\">Loading…</div>\n  <button id=\"fullscreen\" type=\"button\">Fullscreen</button>\n  <script src=\"opengame-bridge.js\"></script>\n  <script src=\"Build/{{{ LOADER_FILENAME }}}\"></script>\n  <script>\n    var statusElement = document.getElementById('status');\n    var config = {\n      dataUrl: 'Build/{{{ DATA_FILENAME }}}',\n      frameworkUrl: 'Build/{{{ FRAMEWORK_FILENAME }}}',\n      codeUrl: 'Build/{{{ CODE_FILENAME }}}',\n#if MEMORY_FILENAME\n      memoryUrl: 'Build/{{{ MEMORY_FILENAME }}}',\n#endif\n#if SYMBOLS_FILENAME\n      symbolsUrl: 'Build/{{{ SYMBOLS_FILENAME }}}',\n#endif\n      streamingAssetsUrl: 'StreamingAssets',\n      companyName: {{{ JSON.stringify(COMPANY_NAME) }}},\n      productName: {{{ JSON.stringify(PRODUCT_NAME) }}},\n      productVersion: {{{ JSON.stringify(PRODUCT_VERSION) }}}\n    };\n    createUnityInstance(document.getElementById('unity-canvas'), config, function (progress) {\n      statusElement.textContent = 'Loading ' + Math.round(progress * 100) + '%';\n    }).then(function () {\n      statusElement.remove();\n      // Ready belongs to the game's first playable scene, not the wasm loader.\n    }).catch(function () { statusElement.textContent = 'The game could not load. Reload to try again.'; });\n    document.getElementById('fullscreen').addEventListener('click', function () {\n      OpenGame.bridge.request('fullscreen', '{}');\n    });\n  </script>\n</body>\n</html>\n";
            Assert.That(TemplateInstaller.IsEdited(release), Is.False);
            Assert.That(TemplateInstaller.IsEdited(release.Replace("Fullscreen</button>", "Full</button>")), Is.True);
        }

        // The template's own defects from Cinderhold (24 Oct 2026), held as text because the
        // page only runs inside a Unity build.
        [Test] public void ThePageRoutesErrorsAwayFromAlertAndHasNoFullscreenButton()
        {
            var page = PackagePage;
            StringAssert.Contains("errorHandler: function (message) { fail(message); return true; }", page);
            StringAssert.Contains(".catch(function (reason)", page, "most load errors reject the promise rather than reach showBanner");
            StringAssert.Contains("showBanner:", page);
            StringAssert.Contains("canvas.focus()", page);
            StringAssert.DoesNotContain("<button", page);
            StringAssert.DoesNotContain("OpenGame.bridge.request", page, "an unguarded bridge call throws on every click when the bridge failed to load");
            StringAssert.DoesNotContain("statusElement.remove()", page, "errors during play need the status line");
        }
    }
}
