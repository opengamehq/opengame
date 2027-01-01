using System.Runtime.CompilerServices;
[assembly: InternalsVisibleTo("OpenGame.Tests")]
// Answers are read into these types by reflection, which IL2CPP's stripping does not see. Unity reads no
// link.xml inside a package.
[assembly: UnityEngine.Scripting.Preserve]
