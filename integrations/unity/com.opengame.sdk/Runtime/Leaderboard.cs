using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using OpenGame.Bridge;

namespace OpenGame
{
    public sealed class Leaderboard
    {
        public string Key { get; }
        internal Leaderboard(string key) { Key = key; }
        public Task<Result<ScoreReceipt>> Submit(double score, JObject meta = null) => Dispatcher.Request<ScoreReceipt>("board.submit", new { key = Key, score, meta });
        public Task<Result<LeaderboardPage>> Top(int? limit = null) => Dispatcher.Request<LeaderboardPage>("board.top", new { key = Key, limit });
        public Task<Result<ScoreEntry>> Me() => Dispatcher.Request<ScoreEntry>("board.me", new { key = Key });
        public Task<Result<LeaderboardPage>> Around() => Dispatcher.Request<LeaderboardPage>("board.around", new { key = Key });
    }
}
