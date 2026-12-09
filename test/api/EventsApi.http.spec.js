// Sends real HTTP requests through the SDK to a local server, to check the
// HTTP client wiring (URL, method, auth header, JSON body) and the shapes the
// callback receives on success and on each kind of failure.

var http = require('http');
var expect = require('expect.js');
var mParticle = require('../../src/mparticle');

describe('EventsApi over HTTP', function() {
  var server;
  var received;
  var respond;

  before(function(done) {
    server = http.createServer(function(req, res) {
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
    server.listen(0, '127.0.0.1', done);
  });

  after(function(done) {
    if (server.closeAllConnections) server.closeAllConnections();
    server.close(done);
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
    var event = new mParticle.AppEvent(mParticle.AppEvent.CustomEventType.other, 'test event');
    b.addEvent(event);
    return b;
  }

  beforeEach(function() {
    received = null;
    respond = reply(202, 'application/json', '');
  });

  it('posts a batch as JSON with basic auth', function(done) {
    api().uploadEvents(batch(), function(error) {
      expect(error).to.be(null);
      expect(received.method).to.be('POST');
      expect(received.url).to.be('/v2/events');
      expect(received.headers['content-type']).to.match(/^application\/json/);
      expect(received.headers.authorization).to.be(
        'Basic ' + Buffer.from('key:secret').toString('base64'));
      var body = JSON.parse(received.body);
      expect(body.environment).to.be('development');
      expect(body.events[0].data.event_name).to.be('test event');
      done();
    });
  });

  it('posts an array of batches to the bulk endpoint', function(done) {
    api().bulkUploadEvents([batch(), batch()], function(error) {
      expect(error).to.be(null);
      expect(received.url).to.be('/v2/bulkevents');
      expect(JSON.parse(received.body)).to.have.length(2);
      done();
    });
  });

  it('passes a JSON HTTP error and the response to the callback', function(done) {
    respond = reply(400, 'application/json', '{"errors":[{"code":"BAD"}]}');
    api().uploadEvents(batch(), function(error, data, response) {
      expect(error).to.be.an(Error);
      expect(error.status).to.be(400);
      expect(response.status).to.be(400);
      expect(response.body.errors[0].code).to.be('BAD');
      done();
    });
  });

  it('passes a plain-text HTTP error with its text to the callback', function(done) {
    respond = reply(500, 'text/plain', 'upstream failed');
    api().uploadEvents(batch(), function(error, data, response) {
      expect(error).to.be.an(Error);
      expect(error.status).to.be(500);
      expect(error.response.text).to.be('upstream failed');
      expect(response.status).to.be(500);
      expect(response.text).to.be('upstream failed');
      done();
    });
  });

  it('passes a parse error and no response for malformed JSON', function(done) {
    respond = reply(200, 'application/json', '{not json');
    api().uploadEvents(batch(), function(error, data, response) {
      expect(error).to.be.an(Error);
      expect(error.rawResponse).to.be('{not json');
      expect(data).to.be(null);
      expect(response).to.be(undefined);
      done();
    });
  });

  it('passes a timeout error when the server does not answer in time', function(done) {
    respond = function() {}; // never answer
    api(200).uploadEvents(batch(), function(error, data, response) {
      expect(error).to.be.an(Error);
      expect(error.code).to.be('ECONNABORTED');
      expect(error.timeout).to.be(200);
      expect(response).to.be(undefined);
      done();
    });
  });
});
