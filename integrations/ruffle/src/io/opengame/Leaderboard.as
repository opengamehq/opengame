package io.opengame {
    public final class Leaderboard {
        private var client:OpenGame;
        private var key:String;

        public function Leaderboard(client:OpenGame, key:String) { this.client = client; this.key = key; }
        public function submit(score:Number, done:Function = null, meta:Object = null):uint {
            return client.request("board.submit", {key: key, score: score, meta: meta == null ? {} : meta}, done);
        }
        public function top(done:Function, limit:Number = NaN):uint {
            var args:Object = {key: key};
            if (!isNaN(limit)) args.limit = limit;
            return client.request("board.top", args, done);
        }
        public function me(done:Function):uint { return client.request("board.me", {key: key}, done); }
        public function around(done:Function):uint { return client.request("board.around", {key: key}, done); }
    }
}
