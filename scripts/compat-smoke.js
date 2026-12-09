// Runs the SDK's HTTP path on Node.js versions the test tooling can't run
// on. Needs only the runtime dependencies (npm ci --omit=dev) and Node's
// own assert module. Sends requests to a local server, never to mParticle.

var assert = require('assert');
var http = require('http');
var mParticle = require('../src/mparticle');

var received;
var respond;

var server = http.createServer(function(req, res) {
  var chunks = [];
  req.on('data', function(chunk) { chunks.push(chunk); });
  req.on('end', function() {
    received = {
      method: req.method,
      url: req.url,
      headers: req.headers,
      body: Buffer.concat(chunks).toString('utf8')
    };
    respond(res);
  });
});

function reply(status, contentType, body) {
  return function(res) {
    res.statusCode = status;
    res.setHeader('Content-Type', contentType);
    res.end(body);
  };
}

function api(timeout) {
  var client = new mParticle.ApiClient();
  client.basePath = 'http://127.0.0.1:' + server.address().port + '/v2';
  if (timeout) client.timeout = timeout;
  return new mParticle.EventsApi(new mParticle.Configuration('key', 'secret'), client);
}

function batch() {
  var b = new mParticle.Batch(mParticle.Batch.Environment.development);
  b.addEvent(new mParticle.AppEvent(mParticle.AppEvent.CustomEventType.other, 'test event'));
  return b;
}

var cases = [
  ['posts a batch as JSON with basic auth', function(done) {
    respond = reply(202, 'application/json', '');
    api().uploadEvents(batch(), function(error) {
      assert.strictEqual(error, null);
      assert.strictEqual(received.method, 'POST');
      assert.strictEqual(received.url, '/v2/events');
      assert.ok(/^application\/json/.test(received.headers['content-type']));
      assert.strictEqual(received.headers.authorization,
        'Basic ' + Buffer.from('key:secret').toString('base64'));
      assert.strictEqual(JSON.parse(received.body).events[0].data.event_name, 'test event');
      done();
    });
  }],
  ['posts an array of batches to the bulk endpoint', function(done) {
    respond = reply(202, 'application/json', '');
    api().bulkUploadEvents([batch(), batch()], function(error) {
      assert.strictEqual(error, null);
      assert.strictEqual(received.url, '/v2/bulkevents');
      assert.strictEqual(JSON.parse(received.body).length, 2);
      done();
    });
  }],
  ['passes a JSON error response to the callback', function(done) {
    respond = reply(400, 'application/json', '{"errors":[{"code":"bad"}]}');
    api().uploadEvents(batch(), function(error, data, response) {
      assert.strictEqual(error.status, 400);
      assert.strictEqual(response.body.errors[0].code, 'bad');
      done();
    });
  }],
  ['reports a timeout', function(done) {
    respond = function() {};
    api(200).uploadEvents(batch(), function(error, data, response) {
      assert.strictEqual(error.code, 'ECONNABORTED');
      assert.strictEqual(response, undefined);
      done();
    });
  }]
];

var deadline = setTimeout(function() {
  console.error('FAILED: a callback was never called');
  process.exit(1);
}, 30000);

function run(i) {
  if (i === cases.length) {
    clearTimeout(deadline);
    if (server.closeAllConnections) server.closeAllConnections();
    server.close();
    console.log('compat smoke: ' + cases.length + ' passed on Node.js ' + process.version);
    return;
  }
  received = null;
  cases[i][1](function() {
    console.log('ok - ' + cases[i][0]);
    run(i + 1);
  });
}

process.on('uncaughtException', function(err) {
  console.error('FAILED: ' + err.stack);
  process.exit(1);
});

server.listen(0, '127.0.0.1', function() { run(0); });
