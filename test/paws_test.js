const fs = require('fs');
const assert = require('assert');
const sinon = require('sinon');
const m_response = require('@alertlogic/al-aws-collector-js').CfnResponse;
const ddLambda = require('datadog-lambda-js');

const pawsMock = require('./paws_mock');
var m_alCollector = require('@alertlogic/al-collector-js');
var PawsCollector = require('../paws_collector').PawsCollector;
const m_al_aws = require('@alertlogic/al-aws-collector-js');
const moment = require('moment');
const pawsStub = require('./paws_stub');
const {
    CloudWatch
} = require("@aws-sdk/client-cloudwatch"),
{
    DynamoDB
} = require("@aws-sdk/client-dynamodb"),
{
    KMS
} = require("@aws-sdk/client-kms"),
{
    SQS
} = require("@aws-sdk/client-sqs"),
{
    SSM
} = require("@aws-sdk/client-ssm");
var alserviceStub = {};
var responseStub = {};
var setEnvStub = {};
var sqsSendMessageBatchStub = {};

function setAlServiceStub() {
    alserviceStub.get = sinon.stub(m_alCollector.AlServiceC.prototype, 'get').callsFake(
        function fakeFn(path, extraOptions) {
            return new Promise(function(resolve, reject) {
                var ret = null;
                switch (path) {
                    case '/residency/default/services/ingest/endpoint':
                        ret = {
                            ingest: 'new-ingest-endpoint'
                        };
                        break;
                    case '/residency/default/services/azcollect/endpoint':
                        ret = {
                            azcollect: 'new-azcollect-endpoint'
                        };
                        break;
                    case '/residency/default/services/collector_status/endpoint':
                        ret = {
                            collector_status: 'new-collector-status-endpoint'
                        };
                        break;
                    default:
                        break;
                }
                return resolve(ret);
            });
        });
    alserviceStub.post = sinon.stub(m_alCollector.AlServiceC.prototype, 'post').callsFake(
        function fakeFn(path, extraOptions) {
            return new Promise(function(resolve, reject) {
                return resolve({});
            });
        });
    alserviceStub.put = sinon.stub(m_alCollector.AlServiceC.prototype, 'put').callsFake(
        function fakeFn(path, extraOptions) {
            return new Promise(function(resolve, reject) {
                return resolve();
            });
        });
    alserviceStub.del = sinon.stub(m_alCollector.AlServiceC.prototype, 'deleteRequest').callsFake(
        function fakeFn(path) {
            return new Promise(function(resolve, reject) {
                return resolve();
            });
        });
}

function restoreAlServiceStub() {
    alserviceStub.get.restore();
    alserviceStub.post.restore();
    alserviceStub.del.restore();
    alserviceStub.put.restore();
}


function mockSetEnvStub() {
    setEnvStub = sinon.stub(m_al_aws.AlAwsCommon, 'setEnvAsync').callsFake((vars) => {
        const {
            ingest_api,
            azcollect_api,
            collector_status_api
        } = vars;
        process.env.ingest_api = ingest_api ? ingest_api : process.env.ingest_api;
        process.env.azcollect_api = azcollect_api ? azcollect_api : process.env.azcollect_api;
        process.env.collector_status_api = collector_status_api ? collector_status_api : process.env.collector_status_api;
        const returnBody = {
            Environment: {
                Variables: vars
            }
        };
        return Promise.resolve(returnBody);
    });
}

function mockSQSSendMessage(returnObject) {
    pawsStub.mock(SQS, 'sendMessage', function(params) {
        let buf = Buffer.from(JSON.stringify(returnObject));
        return Promise.resolve({ Body: buf });
    });
}

function mockSQSSendMessageBatch(returnObject) {
    sqsSendMessageBatchStub = pawsStub.mock(SQS, 'sendMessageBatch', function(params) {
        let buf = Buffer.from(JSON.stringify(returnObject));
        return Promise.resolve({ Body: buf });
    });
}

function mockDDB(getItemStub, putItemStub, updateItemStub, batchWriteItemStub) {

    const promiseMock = (_params) => {
        return new Promise((resolve, reject) => {
            resolve({});
        });
    };

    pawsStub.mock(DynamoDB, 'getItem', getItemStub ? getItemStub : promiseMock);

    pawsStub.mock(DynamoDB, 'putItem', putItemStub ? putItemStub : promiseMock);

    pawsStub.mock(DynamoDB, 'updateItem', updateItemStub ? updateItemStub : promiseMock);

    pawsStub.mock(DynamoDB, 'batchWriteItem', batchWriteItemStub ? batchWriteItemStub : promiseMock);
}

function restoreDDB() {
    // Restore the actual DDB instance stubs
    pawsStub.restore(DynamoDB, 'getItem');
    pawsStub.restore(DynamoDB, 'putItem');
    pawsStub.restore(DynamoDB, 'updateItem');
    pawsStub.restore(DynamoDB, 'batchWriteItem');
}

function mockCloudWatch() {
    pawsStub.mock(CloudWatch, 'putMetricData', (params) => Promise.resolve({
        httpStatusCode: 200,
        requestId: '12345'
    }));
}

function gen_state_objects(num) {
    return new Array(num).fill(0).map((e, i) => ({ state: 'new-state-' + i }));
}

class TestCollector extends PawsCollector {
    constructor(ctx, creds) {
        super(ctx, creds);
    }

    set mockGetLogsError(msg = null) {
        this._mockGetLogsError = msg;
    }

    get mockGetLogsError() {
        return this._mockGetLogsError;
    }
    pawsInitCollectionState(event) {
        return Promise.resolve({ state: 'initial-state', nextInvocationTimeout: 900 });
    }

    pawsGetLogs(state) {
        if (this._mockGetLogsError) {
            return Promise.reject(new Error(this._mockGetLogsError));
        }
        return Promise.resolve([['log1', 'log2'], { state: 'new-state' }, 900]);
    }

    pawsGetRegisterParameters(event) {
        return { register: 'test-param' };
    }

    pawsFormatLog(msg) {
        const collector = this;

        let formattedMsg = {
            messageTs: 12345678,
            priority: 11,
            progName: 'OktaCollector',
            message: JSON.stringify(msg),
            messageType: 'json/aws.test',
            applicationId: collector.application_id
        };
        return formattedMsg;
    }
}

class TestMaxLogSizeCollector extends PawsCollector {
    constructor(ctx, creds) {
        super(ctx, creds);
    }

    set mockGetLogsError(msg = null) {
        this._mockGetLogsError = msg;
    }

    get mockGetLogsError() {
        return this._mockGetLogsError;
    }

    pawsInitCollectionState(event) {
        return Promise.resolve({ state: 'initial-state', nextInvocationTimeout: 900 });
    }

    pawsGetLogs(state) {
        const logs = [];
        for (let i = 0; i < 25000; i++) {
            logs.push('log' + Math.random());
        }
        return Promise.resolve([logs, { state: 'new-state' }, 900]);
    }

    pawsGetRegisterParameters(event) {
        return { register: 'test-param' };
    }

    pawsFormatLog(msg) {
        const collector = this;

        let formattedMsg = {
            messageTs: 12345678,
            priority: 11,
            progName: 'OktaCollector',
            message: JSON.stringify(msg),
            messageType: 'json/aws.test',
            applicationId: collector.application_id
        };
        return formattedMsg;
    }
}

class TestCollectorNoOverrides extends PawsCollector {
    constructor(ctx, creds) {
        super(ctx, creds);
    }
}

class TestCollectorMultiState extends PawsCollector {
    constructor(ctx, creds) {
        super(ctx, creds);
    }

    pawsInitCollectionState(event) {
        return Promise.resolve({ state: 'initial-state-1', nextInvocationTimeout: 900 });
    }

    pawsGetLogs(state) {
        return Promise.resolve([['log1', 'log2'], gen_state_objects(98), 900]);
    }

    pawsGetRegisterParameters(event) {
        return { register: 'test-param' };
    }

    pawsFormatLog(msg) {
        const collector = this;

        let formattedMsg = {
            messageTs: 12345678,
            priority: 11,
            progName: 'OktaCollectorArrayState',
            message: JSON.stringify({ test: 'message' }),
            messageType: 'json/aws.test',
            applicationId: collector.application_id
        };

        return formattedMsg;
    }
}

describe('Unit Tests', function() {
    beforeEach(function() {
        pawsStub.mock(KMS, 'decrypt', function(params) {
            const data = {
                Plaintext: Buffer.from('decrypted-aims-sercret-key')
            };
            return Promise.resolve(data);
        });
        pawsStub.mock(KMS, 'encrypt', function(params) {
            const data = {
                CiphertextBlob: Buffer.from('creds-from-file').toString('base64')
            };
            return Promise.resolve(data);
        });

        pawsStub.mock(SSM, 'getParameter', function(params) {
            const data = process.env.ssm_direct ? 'decrypted-aims-sercret-key' : Buffer.from('decrypted-aims-sercret-key');
            return Promise.resolve({ Parameter: { Value: process.env.ssm_direct ? data : data.toString('base64') } });
        });

        responseStub = sinon.stub(m_response, 'send').callsFake(
            function fakeFn(event, mockContext, responseStatus, responseData, physicalResourceId) {
                return Promise.resolve();
            });

        setAlServiceStub();
        mockSetEnvStub();

        mockSQSSendMessage({});
        mockSQSSendMessageBatch({});
    });

    afterEach(function(){
        if(fs.existsSync('/tmp/paws_creds')){
            fs.unlinkSync('/tmp/paws_creds');
        }
        restoreAlServiceStub();
        setEnvStub.restore();
        responseStub.restore();
        pawsStub.restore(KMS, 'decrypt');
        pawsStub.restore(KMS, 'encrypt');
        pawsStub.restore(SSM, 'getParameter');
        pawsStub.restore(SQS, 'sendMessage');
        sqsSendMessageBatchStub.restore();
        pawsStub.restore(CloudWatch, 'putMetricData');
        // Register paths may set collector_id to 'none' when azcollect returns no id.
        process.env.collector_id = 'collector-id';
    });

    describe('Credential file caching tests', function() {
        const TMP_CREDS_PATH = '/tmp/paws_creds';

        afterEach(function() {
            delete process.env.ssm_direct;
            if (fs.existsSync(TMP_CREDS_PATH)) {
                fs.unlinkSync(TMP_CREDS_PATH);
            }
        });

        it('Gets a creds and set into file', async function() {
            delete process.env.ssm_direct;
            const creds = await TestCollector.load();
            const testCred = Buffer.from(creds.pawsCreds.secret).toString('base64');
            assert.equal(fs.existsSync(TMP_CREDS_PATH), true);
            assert.equal(fs.readFileSync(TMP_CREDS_PATH, 'base64'), testCred);
        });

        it('Caches the file correctly if ssm-direct true', async function() {
            process.env.ssm_direct = 'true';
            const creds = await TestCollector.load();
            assert.equal(fs.existsSync(TMP_CREDS_PATH), true);
            assert.equal(fs.readFileSync(TMP_CREDS_PATH, 'utf-8'), creds.pawsCreds.secret);
        });

        it('Gets a cached file correctly and ssm getParameter not called if file exist ', async function() {
            delete process.env.ssm_direct;
            fs.writeFileSync(TMP_CREDS_PATH, 'alwaysdrinkyourovaltine', 'base64');
            await TestCollector.load();
            assert.notEqual(fs.readFileSync(TMP_CREDS_PATH, 'base64').length, 0);
        });

        it('Caches the file correctly', async function() {
            delete process.env.ssm_direct;
            const creds = await TestCollector.load();
            const testCred = Buffer.from(creds.pawsCreds.secret).toString('base64');
            assert.equal(fs.existsSync(TMP_CREDS_PATH), true);
            assert.equal(fs.readFileSync(TMP_CREDS_PATH, 'base64'), testCred);
        });
    });
    describe('Send DD metric Tests', function() {
        it('sends DD metric', function(done) {
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                    done();
                },
                succeed: function() {
                    done();
                }
            };

            const ddLambdaSendMetricStub = sinon.stub(ddLambda, 'sendDistributionMetric').callsFake(() => true);

            TestCollector.load().then(function(creds) {
                var collector = new TestCollector(ctx, creds);
                collector.reportDDMetric('test_metric', 2);

                assert(ddLambdaSendMetricStub.calledWith('paws_okta.test_metric'));
                done();
            });
        });
    });
    describe('State Deduplicationt Tests', function() {
        afterEach(function() {
            restoreDDB();
        });
        it('creates a new DDB item when the states does not exist', async function() {
            const fakeFun = function(_params) { return Promise.resolve({}); };
            const putItemStub = sinon.stub().callsFake(fakeFun);
            const updateItemStub = sinon.stub().callsFake(fakeFun);

            mockDDB(null, putItemStub, updateItemStub);
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {},
                succeed: function() {}
                
            };

            const testEvent = {
                Records: [pawsMock.MOCK_SQS_RECORD]
            };

            const creds = await TestCollector.load();
            var collector = new TestCollector(ctx, creds);
            await collector.handleEvent(testEvent);

            const putItemArgs = putItemStub.args[0][0];
            const updateItemArgs = updateItemStub.args[0][0];
            assert.equal(putItemStub.called, true, 'should put a new item in');
            assert.equal(updateItemStub.called, true, 'should update the item to complete');
            assert.equal(putItemArgs.Item.MessageId.S, pawsMock.MOCK_SQS_RECORD.messageId);
            assert.equal(putItemArgs.ConditionExpression, 'attribute_not_exists(CollectorId) AND attribute_not_exists(MessageId)');
            assert.equal(updateItemArgs.Key.MessageId.S, pawsMock.MOCK_SQS_RECORD.messageId);
        });
        it('handles conditional put race by treating it as duplicate state', async function() {
            const mockRecord = pawsMock.MOCK_SQS_RECORD;
            const getItemStub = sinon.stub().callsFake(() => Promise.resolve({}));
            const putItemStub = sinon.stub().callsFake(() => Promise.reject({ name: 'ConditionalCheckFailedException' }));
            const updateItemStub = sinon.stub().callsFake(() => Promise.resolve({ data: null }));

            mockDDB(getItemStub, putItemStub, updateItemStub);

            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: sinon.spy(),
                succeed: sinon.spy()
            };

            const testEvent = {
                Records: [
                    mockRecord
                ]
            };

            const creds = await TestCollector.load();
            var collector = new TestCollector(ctx, creds);
            await collector.handleEvent(testEvent).catch(() => null);

            assert.equal(getItemStub.called, true, 'should read current state record');
            assert.equal(putItemStub.called, true, 'should attempt conditional insert');
            assert.equal(updateItemStub.notCalled, true, 'should not mark duplicate state as complete/failed');
        });
        it('skips the state if it is already completed', async function() {
            const mockRecord = pawsMock.MOCK_SQS_RECORD;
            const fakeGetFun = function(_params) {
                return new Promise((resolve, reject) => {
                    const mockItem = {
                        Item: {
                            MessageId: { S: mockRecord.messageId },
                            Status: { S: 'COMPLETE' },
                            Updated: { N: `${Date.now() / 1000 - 100}` }
                        }
                    };
                    resolve(mockItem);
                });
            };
            const fakeFun = function(_params) { return Promise.resolve({ data: null }); };
            const getItemStub = sinon.stub().callsFake(fakeGetFun);
            const putItemStub = sinon.stub().callsFake(fakeFun);
            const updateItemStub = sinon.stub().callsFake(fakeFun);

            mockDDB(getItemStub, putItemStub, updateItemStub);

            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: sinon.spy(),
                succeed: sinon.spy()
            };

            const testEvent = {
                Records: [
                    mockRecord
                ]
            };

            const creds = await TestCollector.load();
            var collector = new TestCollector(ctx, creds);
            await collector.handleEvent(testEvent).catch(() => null);

            assert.equal(getItemStub.called, true, 'should get new item');
            assert.equal(putItemStub.notCalled, true, 'should not put a new item in');
            assert.equal(updateItemStub.notCalled, true, 'should not update the item to complete');
        });
        it('throws an error if the state is bing processed by another invocation', async function() {
            const mockRecord = pawsMock.MOCK_SQS_RECORD;
            const fakeGetFun = function(param) {
                const mockItem = {
                    Item: {
                        MessageId: { S: mockRecord.messageId },
                        Status: { S: 'INCOMPLETE' },
                        Updated: { N: `${Date.now() / 1000 - 100}` }
                    }
                };
                return new Promise((resolve, reject) => {
                    resolve(mockItem);
                });
            };
            const fakeFun = function(_params) { return Promise.resolve({ data: null }); };
            const getItemStub = sinon.stub().callsFake(fakeGetFun);
            const putItemStub = sinon.stub().callsFake(fakeFun);
            const updateItemStub = sinon.stub().callsFake(fakeFun);

            mockDDB(getItemStub, putItemStub, updateItemStub);

            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: sinon.spy(),
                succeed: sinon.spy()
            };

            const testEvent = {
                Records: [
                    mockRecord
                ]
            };

            const creds = await TestCollector.load();
            var collector = new TestCollector(ctx, creds);
            await collector.handleEvent(testEvent).catch(() => null);

            assert.equal(getItemStub.called, true, 'should get new item');
            assert.equal(putItemStub.notCalled, true, 'should not put a new item in');
            assert.equal(updateItemStub.notCalled, true, 'should not update the item to complete');
        });
        it('updates the state if it is successful', async function() {
            const fakeFun = function(_params) { return Promise.resolve({ data: null }); };
            const updateItemStub = sinon.stub().callsFake(fakeFun);

            mockDDB(null, null, updateItemStub);

            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {}
            };

            const testEvent = {
                Records: [pawsMock.MOCK_SQS_RECORD]
            };

            const creds = await TestCollector.load();
            var collector = new TestCollector(ctx, creds);
            await collector.handleEvent(testEvent);

            const updateItemArgs = updateItemStub.args[0][0];
            assert.equal(updateItemStub.called, true, 'should update the item to complete');
            assert.equal(updateItemArgs.Key.MessageId.S, pawsMock.MOCK_SQS_RECORD.messageId);
        });
    });
    describe('Poll Request Tests', function() {
        let updateItemStub;
        beforeEach(function() { 
            const fakeFun = function(_params) { return Promise.resolve({ data: null }); };
            updateItemStub = sinon.stub().callsFake(fakeFun);
            mockDDB(null, null, updateItemStub);
        });
        afterEach(function() {
            restoreDDB();
            if( CloudWatch.prototype.putMetricData && CloudWatch.prototype.putMetricData.restore) {
                pawsStub.restore(CloudWatch, 'putMetricData');}
            [
                TestCollector.prototype.pawsGetLogs,
                TestCollector.prototype.updateStateDBEntry,
                TestCollector.prototype.batchLogProcess,
                TestCollector.prototype.checkStateSqsMessage
            ].forEach(fn => {
                if (fn && typeof fn.restore === 'function') {
                    fn.restore();
                }
            });
        });
        
        it('poll request success, single state', async function() {
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                }
            };

            const testEvent = {
                Records: [pawsMock.createMockSQSRecord()]
            };

            const creds = await TestCollector.load();
            var collector = new TestCollector(ctx, creds);
            await collector.handleEvent(testEvent);
        });

        it('poll request error, single state', async function() {
            mockCloudWatch();
            const getRemainingTimeInMillis = sinon.spy(() => 20000);
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail('Invocation should succeed.');
                },
                succeed: function() {
                },
                getRemainingTimeInMillis
            };

            const testEvent = {
                Records: [
                    pawsMock.createMockSQSRecord()
                ]
            };

            const creds = await TestCollector.load();
            var collector = new TestCollector(ctx, creds);
            collector.mockGetLogsError = 'Error getting logs';
            await collector.handleEvent(testEvent);
            sinon.assert.calledOnce(updateItemStub);
        });

        it('does not enqueue new SQS state when remaining time is low', async function() {
            mockCloudWatch();
            const getRemainingTimeInMillis = sinon.spy(() => 1000);
            const updateStateStub = sinon.stub(TestCollector.prototype, 'updateStateDBEntry').callsFake(() => Promise.resolve({ data: null }));
            const getLogsStub = sinon.stub(TestCollector.prototype, 'pawsGetLogs').callsFake(() => Promise.reject(new Error('third party API failed')));

            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function() {},
                succeed: function() {},
                getRemainingTimeInMillis
            };

            const testEvent = {
                Records: [pawsMock.createMockSQSRecord()]
            };

            const creds = await TestCollector.load();
            const collector = new TestCollector(ctx, creds);
            const doneStub = sinon.stub(collector, 'done').resolves();
            const storeCollectionStateStub = sinon.stub(collector, '_storeCollectionState').resolves();

            try {
                await collector.handleEvent(testEvent);
                assert.equal(storeCollectionStateStub.notCalled, true, 'should not enqueue a new state when lambda is near timeout');
                assert.equal(updateStateStub.called, true, 'should update state status before exiting');
                assert.equal(updateStateStub.args[0][1], 'FAILED', 'should mark DDB state as FAILED');
                assert.equal(doneStub.called, true, 'should finish invocation through collector.done');
            } finally {
                doneStub.restore();
                storeCollectionStateStub.restore();
                getLogsStub.restore();
                updateStateStub.restore();
            }
        });

        it('enqueues exactly one retry state when third-party API call fails and time is sufficient', async function() {
            mockCloudWatch();
            const getRemainingTimeInMillis = sinon.spy(() => 20000);
            const getLogsStub = sinon.stub(TestCollector.prototype, 'pawsGetLogs').callsFake(() => Promise.reject(new Error('third party API failed')));

            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail('Invocation should succeed after requeue.');
                },
                succeed: function() {},
                getRemainingTimeInMillis
            };

            const testEvent = {
                Records: [
                    pawsMock.createMockSQSRecord()
                ]
            };

            const creds = await TestCollector.load();
            const collector = new TestCollector(ctx, creds);
            const storeCollectionStateStub = sinon.stub(collector, '_storeCollectionState').resolves();

            try {
                await collector.handleEvent(testEvent);
                sinon.assert.calledOnce(storeCollectionStateStub);
            } finally {
                storeCollectionStateStub.restore();
                getLogsStub.restore();
                pawsStub.restore(CloudWatch, 'putMetricData');
            }
        });

        it('enqueues exactly one retry state when ingest fails and time is sufficient', async function() {
            mockCloudWatch();
            const getRemainingTimeInMillis = sinon.spy(() => 20000);
            const batchLogProcessStub = sinon.stub(TestCollector.prototype, 'batchLogProcess').callsFake(() => Promise.reject(new Error('ingest failed')));

            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail('Invocation should succeed after requeue.');
                },
                succeed: function() {},
                getRemainingTimeInMillis
            };

            const testEvent = {
                Records: [
                    pawsMock.createMockSQSRecord()
                ]
            };

            const creds = await TestCollector.load();
            const collector = new TestCollector(ctx, creds);
            const storeCollectionStateStub = sinon.stub(collector, '_storeCollectionState').resolves();

            try {
                await collector.handleEvent(testEvent);
                sinon.assert.calledOnce(storeCollectionStateStub);
            } finally {
                storeCollectionStateStub.restore();
                batchLogProcessStub.restore();
                pawsStub.restore(CloudWatch, 'putMetricData');
            }
        });

        it('requeues progressed state when a post-ingest step fails', async function() {
            mockCloudWatch();
            const getRemainingTimeInMillis = sinon.spy(() => 20000);
            const updateStateStub = sinon.stub(TestCollector.prototype, 'updateStateDBEntry').callsFake(() => Promise.resolve({ data: null }));
            const getLogsStub = sinon.stub(TestCollector.prototype, 'pawsGetLogs').callsFake(() => {
                return Promise.resolve([['log1', 'log2'], { since: '2021-07-01T02:37:37.617Z', until: '2021-07-01T03:37:37.617Z' }, 900]);
            });

            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail('Invocation should succeed.');
                },
                succeed: function() {},
                getRemainingTimeInMillis
            };

            const testEvent = {
                Records: [
                    pawsMock.createMockSQSRecord()
                ]
            };

            const creds = await TestCollector.load();
            const collector = new TestCollector(ctx, creds);
            const doneStub = sinon.stub(collector, 'done').resolves();
            const reportCollectionDelayStub = sinon.stub(collector, 'reportCollectionDelay').resolves();
            const storeCollectionStateStub = sinon.stub(collector, '_storeCollectionState');
            storeCollectionStateStub.onFirstCall().rejects(new Error('SQS store failed after ingest'));
            storeCollectionStateStub.onSecondCall().resolves();

            try {
                await collector.handleEvent(testEvent);
                assert.equal(storeCollectionStateStub.callCount >= 2, true, 'should store success-path state then requeue on failure');
                const retryStoreCallArgs = storeCollectionStateStub.args[1];
                assert.equal(retryStoreCallArgs[1].since, '2021-07-01T02:37:37.617Z', 'should retry using progressed state returned by pawsGetLogs');
                assert.equal(retryStoreCallArgs[0].retry_count, 1, 'should increment retry_count while re-queuing');
                assert.equal(updateStateStub.callCount, 1, 'should mark state as FAILED on post-ingest failure');
                assert.equal(updateStateStub.args[0][1], 'FAILED', 'should update DDB status to FAILED before re-queue');
            } finally {
                doneStub.restore();
                reportCollectionDelayStub.restore();
                storeCollectionStateStub.restore();
                getLogsStub.restore();
                updateStateStub.restore();
                pawsStub.restore(CloudWatch, 'putMetricData');
            }
        });

        it('poll request success, multiple state', async function() {

            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                }
            };

            const testEvent = {
                Records: [
                    pawsMock.createMockSQSRecord()
                ]
            };

            const creds = await TestCollectorMultiState.load();
            var collector = new TestCollectorMultiState(ctx, creds);
            await collector.handleEvent(testEvent);
        });

        it('sends multiple SQS batches when greater than len privCollectorStates is > 10', function(done) {

            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                    done();
                },
                succeed: function() {
                    done();
                }
            };

            let privCollectorStates = gen_state_objects(72);

            let initialPawsState = {
                priv_collector_state: privCollectorStates
            };

            TestCollectorMultiState.load().then(function(creds) {
                let collector = new TestCollectorMultiState(ctx, creds);
                collector._storeCollectionState(initialPawsState, privCollectorStates, 0).then(() => {
                    assert.equal(sqsSendMessageBatchStub.callCount, 8);
                    done();
                });
            });
        });
        it('Process the logs in batch if logs size >10000', async function() {
            mockCloudWatch();

            let mockSendLogmsgs = sinon.stub(m_alCollector.IngestC.prototype, 'sendLogmsgs').callsFake(
                function fakeFn(data) {
                    return new Promise(function(resolve, reject) {
                        resolve(null);
                    });
                });

            let mockSendLmcstats = sinon.stub(m_alCollector.IngestC.prototype, 'sendLmcstats').callsFake(
                function fakeFn(data) {
                    return new Promise(function(resolve, reject) {
                        resolve(null);
                    });
                });

            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                }
            };

            const testEvent = {
                Records: [
                    pawsMock.createMockSQSRecord()
                ]
            };
            const creds = await TestMaxLogSizeCollector.load();
            try {
                var collector = new TestMaxLogSizeCollector(ctx, creds);
                await collector.handleEvent(testEvent);
                sinon.assert.calledThrice(mockSendLogmsgs);
                sinon.assert.calledThrice(mockSendLmcstats);
            } finally {
                mockSendLogmsgs.restore();
                mockSendLmcstats.restore();
                pawsStub.restore(CloudWatch, 'putMetricData');
            }
        });

        it('Check sendCollectorStatus method call only after Five failed attempt', async function() {
            mockCloudWatch();
            let mockSendCollectorStatus = sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'sendCollectorStatus').callsFake(
                function fakeFn(stream, status) {
                    return Promise.resolve(null);
                });

            let mockPawsGetLogs = sinon.stub(TestCollector.prototype, "pawsGetLogs").callsFake(
                function fakeFn(state) {
                    return Promise.reject({ name: 'OktaApiError', status: 401, errorCode: 'E0000011', errorSummary: 'Invalid token provided' });
                });

            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function (error) { },
                succeed: function () { },
                getRemainingTimeInMillis: function() {
                    return moment().valueOf();
                }
            };

            const testEvent = {
                Records: [pawsMock.createMockSQSRecordWithRetry(4)]
            };
            const creds = await TestCollector.load();
            try {
                var collector = new TestCollector(ctx, creds);
                await collector.handleEvent(testEvent);
                sinon.assert.callCount(mockSendCollectorStatus, 1);
                sinon.assert.calledOnce(mockPawsGetLogs);
            } finally {
                if (mockPawsGetLogs && mockPawsGetLogs.restore) {
                    mockPawsGetLogs.restore();
                }
                if (mockSendCollectorStatus && mockSendCollectorStatus.restore) {
                    mockSendCollectorStatus.restore();
                }
                pawsStub.restore(CloudWatch, 'putMetricData');
                restoreDDB();
            }
        });

        it('Check sendCollectorStatus method not call if failed attempt less < 5', async function() {
            mockCloudWatch();
            let mockSendCollectorStatus = sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'sendCollectorStatus').callsFake(
                function fakeFn(stream, status) {
                    return Promise.resolve(null);
                });

            let mockPawsGetLogs = sinon.stub(TestCollector.prototype, "pawsGetLogs").callsFake(
                function fakeFn(state) {
                    return Promise.reject({ name: 'OktaApiError', status: 401, errorCode: 'E0000011', errorSummary: 'Invalid token provided' });
                });

            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {},
                succeed: function() {},
                getRemainingTimeInMillis: function() {
                    return moment().valueOf();
                }
            };

            const testEvent = {
                Records: [pawsMock.createMockSQSRecordWithRetry(3)]
            };
            const creds = await TestCollector.load();
            try {
                var collector = new TestCollector(ctx, creds);
                await collector.handleEvent(testEvent);
                sinon.assert.callCount(mockSendCollectorStatus, 0);
                sinon.assert.calledOnce(mockPawsGetLogs);
            } finally {
                if (mockPawsGetLogs && mockPawsGetLogs.restore) {
                    mockPawsGetLogs.restore();
                }
                if (mockSendCollectorStatus && mockSendCollectorStatus.restore) {
                    mockSendCollectorStatus.restore();
                }
                pawsStub.restore(CloudWatch, 'putMetricData');
                restoreDDB();
            }
        });

        it('Check body encoding error is handle by uploading the file in s3 bucket and collector return new state', function() {
            mockCloudWatch();
            const ingestError = {
                errorCode: 'AWSC0018',
                message: "AWSC0018 failed at logmsgs : 401 - \"{\\\"error\\\":\\\"body encoding invalid\\\"}",
                httpErrorCode: 400
            };

            let processLog = sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'processLog').callsFake(
                function fakeFn(messages, formatFun, hostmetaElems) {
                    return Promise.reject(ingestError);
                });

            let handleIngestEncodingInvalidErrorMock = sinon.stub(m_al_aws.AlAwsCommon, 'handleIngestEncodingInvalidError').callsFake(
                function fakeFn(error, params) {
                    return Promise.resolve(null);
                });


            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    processLog.restore();
                    handleIngestEncodingInvalidErrorMock.restore();
                    pawsStub.restore(CloudWatch, 'putMetricData');
                    assert.fail(error);
                },
                succeed: function() {
                    sinon.assert.calledOnce(processLog);
                    pawsStub.restore(CloudWatch, 'putMetricData');
                }
            };

            TestCollector.load().then(async function(creds) {
                var collector = new TestCollector(ctx, creds);
                const nextState = { state: 'new-state' };
                try {
                    const result = await collector.batchLogProcess(['log1', 'log2'], nextState, 900);
                    sinon.assert.calledOnce(handleIngestEncodingInvalidErrorMock);
                    assert.equal(result.privCollectorState, nextState);
                    assert.equal(result.nextInvocationTimeout, 900);
                    processLog.restore();
                    handleIngestEncodingInvalidErrorMock.restore();
                } catch (err) {
                    processLog.restore();
                    handleIngestEncodingInvalidErrorMock.restore();
                    assert.fail(err);
                }
            });
        });

        it('Throw the other ingest error except body encoding invalid', function() {
            const ingestError = {
                errorCode: 'AWSC0018',
                message: "AWSC0018 failed at logmsgs :  404 - \"{\"error\":\"Customer Not Active in AIMS\"}",
                httpErrorCode: 404
            };
            let processLog = sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'processLog').callsFake(
                function fakeFn(messages, formatFun, hostmetaElems) {
                    return Promise.reject(ingestError);
                });

            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    processLog.restore();
                    assert.fail(error);
                },
                succeed: function() {
                    processLog.restore();
                    sinon.assert.calledOnce(processLog);
                }
            };


            TestCollector.load().then(async function(creds) {
                var collector = new TestCollector(ctx, creds);
                const nextState = { state: 'new-state' };
                try {
                    await collector.batchLogProcess(['log1', 'log2'], nextState, 900);
                    // throw new Error('Should have thrown');
                } catch (err) {
                    assert.equal(err.errorCode, 'AWSC0018');
                    assert.equal(err.httpErrorCode, 404);
                }
            });
        });
        it('reportApiThrottling', function() {
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                }
            };
            TestCollector.load().then(async function(creds) {
                var collector = new TestCollector(ctx, creds);
                await collector.reportApiThrottling();
                pawsStub.restore(CloudWatch, 'putMetricData');
            });
        });

        it('sets the secret param properly', (done) => {
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                    done();
                },
                succeed: function() {
                    done();
                }
            };

            pawsStub.restore(KMS, 'encrypt');

            pawsStub.mock(SSM, 'putParameter', (params) => Promise.resolve({ Version: 2, Tier: 'Standard' }));

            pawsStub.mock(KMS, 'encrypt', function(params) {
                const data = {
                    CiphertextBlob: Buffer.from(params.Plaintext, 'base64')
                };
                return Promise.resolve(data);
            });

            TestCollector.load().then(function(creds) {
                const collector = new TestCollector(ctx, creds);
                const secretValue = 'a-secret';
                collector.setPawsSecret(secretValue).then((res) => {
                    assert.equal(res.Version, 2);
                    assert.equal(res.Tier, 'Standard');
                    pawsStub.restore(SSM, 'putParameter');
                    done();
                });
            });
        });

        it('reportCollectionDelay', function() {
            mockCloudWatch();
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                }
            };
            TestCollector.load().then(function(creds) {
                var collector = new TestCollector(ctx, creds);
                collector.reportCollectionDelay('2020-01-26T12:08:31.316Z').then(() => {
                    pawsStub.restore(CloudWatch, 'putMetricData');
                });
            });
        });

        it('reportCollectionDelay swallows cloudwatch throttling error', function() {
            const throttlingError = {
                message: 'Rate exceeded, Throttling',
                name: 'ThrottlingException',
                $fault: 'client',
                $metadata: {
                    httpStatusCode: 400
                }
            };
            pawsStub.mock(CloudWatch, 'putMetricData', (_params) => Promise.reject(throttlingError));
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                },
                getRemainingTimeInMillis: function() {
                    return 20000;
                }
            };

            TestCollector.load().then(async function(creds) {
                var collector = new TestCollector(ctx, creds);
                await collector.reportCollectionDelay('2020-01-26T12:08:31.316Z');
                pawsStub.restore(CloudWatch, 'putMetricData');
            });
        });

        it('reportClientError', function() {

            mockCloudWatch();
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                }
            };

            let errorObj = { name: 'OktaApiError', status: 401, errorCode: 'E0000011', errorSummary: 'Invalid token provided' };

            TestCollector.load().then(async function(creds) {
                var collector = new TestCollector(ctx, creds);
                await collector.reportClientError(errorObj);
                pawsStub.restore(CloudWatch, 'putMetricData');
            });
        });
        it('reportErrorToIngestApi', function() {
            mockCloudWatch();
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                }
            };

            let errorObj = { name: 'StatusCodeError', statusCode: 401, errorCode: 'E0000011', message: '401 - undefined' };

            TestCollector.load().then(async function(creds) {
                var collector = new TestCollector(ctx, creds);
                await collector.reportErrorToIngestApi(errorObj);
                pawsStub.restore(CloudWatch, 'putMetricData');
            });
        });

        it('reportDuplicateLogCount', function() {
            mockCloudWatch();
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                }
            };

            TestCollector.load().then(async function(creds) {
                var collector = new TestCollector(ctx, creds);
                await collector.reportDuplicateLogCount(6);
                pawsStub.restore(CloudWatch, 'putMetricData');
            });
        });

        it('reportDuplicateLogCount skips cloudwatch publish on low remaining lambda time', function() {
            const putMetricDataStub = pawsStub.mock(CloudWatch, 'putMetricData', (params) => Promise.resolve(null));
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                },
                getRemainingTimeInMillis: function() {
                    return 1000;
                }
            };

            TestCollector.load().then(async function(creds) {
                var collector = new TestCollector(ctx, creds);
                await collector.reportDuplicateLogCount(6);
                assert.equal(putMetricDataStub.notCalled, true, 'should skip optional cloudwatch metric publish on low time');
                pawsStub.restore(CloudWatch, 'putMetricData');
            });
        });

        it('reportDuplicateLogCount swallows cloudwatch throttling error', function() {
            const throttlingError = {
                message: 'Rate exceeded, Throttling',
                name: 'ThrottlingException',
                $fault: 'client',
                $metadata: {
                    httpStatusCode: 400
                }
            };
            pawsStub.mock(CloudWatch, 'putMetricData', (_params) => Promise.reject(throttlingError));
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                },
                getRemainingTimeInMillis: function() {
                    return 20000;
                }
            };

            TestCollector.load().then(async function(creds) {
                var collector = new TestCollector(ctx, creds);
                await collector.reportDuplicateLogCount(6);
                pawsStub.restore(CloudWatch, 'putMetricData');
            });
        });

        it('reportDuplicateLogCount detects throttling from structured fields without relying on message', function() {
            const throttlingError = {
                name: 'AccessDeniedException',
                code: 'SomeOtherError',
                message: 'request failed',
                $fault: 'client',
                $retryable: {
                    throttling: true
                },
                $metadata: {
                    httpStatusCode: 400
                }
            };
            pawsStub.mock(CloudWatch, 'putMetricData', (_params) => Promise.reject(throttlingError));
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                },
                getRemainingTimeInMillis: function() {
                    return 20000;
                }
            };

            TestCollector.load().then(async function(creds) {
                var collector = new TestCollector(ctx, creds);
                await collector.reportDuplicateLogCount(6);
                pawsStub.restore(CloudWatch, 'putMetricData');
            });
        });

        it('reportCollectorStatus', function() {
            mockCloudWatch();
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                }
            };
            TestCollector.load().then(async function(creds) {
                var collector = new TestCollector(ctx, creds);
                const status = 'ok';
                await collector.reportCollectorStatus(status).then(() => {
                    pawsStub.restore(CloudWatch, 'putMetricData');
                });
            });
        });

        it('reportCollectorStatus swallows cloudwatch throttling error', function() {
            const throttlingError = {
                message: 'Rate exceeded, Throttling',
                name: 'ThrottlingException',
                $fault: 'client',
                $metadata: {
                    httpStatusCode: 400
                }
            };
            pawsStub.mock(CloudWatch, 'putMetricData', (_params) => Promise.reject(throttlingError));
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                }
            };

            TestCollector.load().then(async function(creds) {
                var collector = new TestCollector(ctx, creds);
                await collector.reportCollectorStatus('ok');
                pawsStub.restore(CloudWatch, 'putMetricData');
            });
        });
    });

    describe('Register Tests', function() {
        it('Register success', async function() {
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                }
            };

            const testEvent = {
                "RequestType": "Create",
                "ServiceToken": "arn:aws:lambda:eu-west-1:352283894008:function:username-test-remov-GetEndpointsLambdaFuncti-RVS9Y1YR1GJR",
                "ResponseURL": "https://cloudformation-custom-resource-response-euwest1.s3-eu-west-1.amazonaws.com/arn%3Aaws%3Acloudformation%3Aeu-west-1%3A352283894008%3Astack/username-test-removed-creds-4/b8d29ba0-c499-11e7-a296-503abe701cd1%7CEndpointAPIs%7Cf0e0cab3-b258-4058-b56a-820c76ff30a5?AWSAccessKeyId=AKIAJ7MCS7PVEUOADEEA&Expires=1510162268&Signature=i83yhDz11gTyT4ACewvG6yKRjp4%3D",
                "StackId": "arn:aws:cloudformation:eu-west-1:352283894008:stack/username-test-removed-creds-4/b8d29ba0-c499-11e7-a296-503abe701cd1",
                "RequestId": "f0e0cab3-b258-4058-b56a-820c76ff30a5",
                "LogicalResourceId": "EndpointAPIs",
                "ResourceType": "AWS::CloudFormation::CustomResource",
                "ResourceProperties": {
                    "ServiceToken": "arn:aws:lambda:eu-west-1:352283894008:function:username-test-remov-GetEndpointsLambdaFuncti-RVS9Y1YR1GJR",
                    "StackName": "username-test-1",
                    "AwsAccountId": "352283894008",
                    "VpcId": "vpc-id",
                    "LogGroup": "log-group-name"
                }
            };

            const creds = await PawsCollector.load();
            var collector = new TestCollector(ctx, creds);
            await collector.handleEvent(testEvent);
            assert.equal(responseStub.called, true, 'should send cfn response');
        });
    });
    describe('Format Log Tests', function(){
        it('Format success', function(done) {
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                }
            };

            const formattedMsg = {
                messageTs: 12345678,
                priority: 11,
                progName: 'OktaCollector',
                message: '"test"',
                messageType: 'json/aws.test',
                applicationId: 'paws'
            };

            TestCollector.load().then((creds) => {
                let collector = new TestCollector(ctx, creds);
                let bindFormat = collector.pawsFormatLog.bind(collector);
                const returned = bindFormat("test");
                assert.deepEqual(returned, formattedMsg);
                done();
            });
        });
        it('Format throw', function(done) {
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                }
            };
            PawsCollector.load().then((creds) => {
                var collector = new TestCollectorNoOverrides(ctx, creds);
                assert.throws(function() { collector.pawsFormatLog("test"); }, Error);
                done();
            });
        });
    });

    describe('Get Log Tests', function() {
        afterEach(function() {
            // Restore pawsGetLogs spy if it was created
            if (TestCollector.prototype.pawsGetLogs && TestCollector.prototype.pawsGetLogs.restore) {
                TestCollector.prototype.pawsGetLogs.restore();
            }
            restoreDDB();
        });

        it('Get Log success', async function() {
            mockDDB(null, null, null, null);
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                }
            };

            const callbackStub = sinon.spy(TestCollector.prototype, "pawsGetLogs");
            var aimsCreds = pawsMock.AIMS_TEST_CREDS;
            var pawsCreds = pawsMock.PAWS_TEST_CREDS;
            var collector = new TestCollector(ctx, { aimsCreds, pawsCreds });
            const mockState = { state: 'initial-state' };

            const [logs, newState, newTimeout] = await collector.pawsGetLogs(mockState);
            assert.ok(callbackStub.called);
            assert.equal(logs.length, 2);
            assert.deepEqual(newState, { state: 'new-state' });
            assert.equal(newTimeout, 900);
            callbackStub.restore();
        });

        it('Get Log throw', function() {
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                }
            };

            const state = { state: 'initial-state' };
            //const callbackStub = sinon.stub(TestCollector.prototype, "pawsGetLogs");
            PawsCollector.load().then((creds) => {
                var collector = new TestCollectorNoOverrides(ctx, creds);
                assert.throws(async function() { await collector.pawsGetLogs(state); }, Error);
            });
        });
    });
    describe('Init Collection Tests', function() {
        it('Init Collection State success', async function() {
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                }
            };
            const testEvent = { "event": "create" };
            const callbackStub = sinon.spy(TestCollector.prototype, "pawsInitCollectionState");
            try {
                const creds = await PawsCollector.load();
                var collector = new TestCollector(ctx, creds);
                const result = await collector.pawsInitCollectionState(testEvent);
                assert.ok(callbackStub.called);
                assert.deepEqual(result, { state: 'initial-state', nextInvocationTimeout: 900 });
            } finally {
                callbackStub.restore();
            }
        });
        it('Init Collection State throw', function() {
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                }
            };

            const testEvent = { "event": "create" };
            //const callbackStub = sinon.stub(TestCollector.prototype, "pawsInitCollectionState");
            PawsCollector.load().then((creds) => {
                var collector = new TestCollectorNoOverrides(ctx, creds);
                assert.throws(async function() { await collector.pawsInitCollectionState(testEvent); }, Error);
            });
        });
    });
    describe('Get Register Parameters Tests', function() {
        it('Get Register Parameters populated', function() {
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                }
            };

            const testEvent = { "event": "create" };
            PawsCollector.load().then(async (creds) => {
                var collector = new TestCollector(ctx, creds);
                const objectWithRegistrationProperties = await collector.pawsGetRegisterParameters(testEvent);
                assert.deepEqual(objectWithRegistrationProperties, { register: 'test-param' });
            });
        });
        it('Get Register Parameters empty', function() {
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                }
            };

            const testEvent = { "event": "create" };
            PawsCollector.load().then((creds) => {
                var collector = new TestCollectorNoOverrides(ctx, creds);
                const objectWithRegistrationProperties = collector.pawsGetRegisterParameters(testEvent);
                assert.deepEqual(objectWithRegistrationProperties, {});
            });
        });
    });

    describe('removeDuplicatedItem', function() {
        afterEach(function() {
            restoreDDB();
        });
        it('Added the data if item not exist', function(done) {
            const fakeFun = function(_params) { return Promise.resolve({ data: null }); };
            const putItemStub = sinon.stub().callsFake(fakeFun);
            mockDDB(null, putItemStub, null);

            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                    done();
                },
                succeed: function() {
                    const putItemArgs = putItemStub.args[0][0];
                    assert.equal(putItemArgs.called, true, 'should added the item');
                    assert.equal(putItemArgs.Key.Id.S, "c5d8e7ea-90b0-4549-9746-f67c8f6c00");
                    done();
                }
            };

            PawsCollector.load().then(async (creds) => {
                var collector = new TestCollectorNoOverrides(ctx, creds);
                try {
                    const uniqueLogs = await collector.removeDuplicatedItem(pawsMock.MOCK_LOGS, 'Id');
                    assert.deepEqual(uniqueLogs.length, pawsMock.MOCK_LOGS.length);
                    done();
                } catch (error) {
                    assert.fail(error);
                    done();
                }
            });
        });

        it('Discard record if it is duplicate', function() {
            const ddbError = {
                "message": "The conditional request failed",
                "name": "ConditionalCheckFailedException",
                "time": "2021-09-01T12:34:56.789Z",
                "requestId": "12345678-1234-1234-1234-123456789012",
                "statusCode": 400,
                "retryable": false
            };
            const putItemStub = sinon.stub().callsFake(
                function(_params) {
                    return Promise.reject(ddbError);
                });

            mockDDB(null, putItemStub, null);

            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                    const putItemArgs = putItemStub.args[0][0];
                    assert.equal(putItemArgs.called, true, 'should added the item');
                    assert.equal(putItemArgs.Key.Id.S, "c5d8e7ea-90b0-4549-9746-f67c8f6c00");
                }
            };
            pawsStub.mock(CloudWatch, 'putMetricData', (params) => Promise.resolve(null));
            PawsCollector.load().then(async (creds) => {
                var collector = new TestCollectorNoOverrides(ctx, creds);
                try {
                    const uniqueLogs = await collector.removeDuplicatedItem(pawsMock.MOCK_LOGS, 'Id');
                    assert.equal(uniqueLogs.length, 0);
                    pawsStub.restore(CloudWatch, 'putMetricData');
                } catch (error) {
                    pawsStub.restore(CloudWatch, 'putMetricData');
                    assert.fail(error);
                }
            });
        });

        it('Added only not existing item and discard duplicate item', function(done) {
            let ddbError = {
                "message": "The conditional request failed",
                "name": "ConditionalCheckFailedException",
                "time": "2021-09-01T12:34:56.789Z",
                "requestId": "12345678-1234-1234-1234-123456789012",
                "statusCode": 400,
                "retryable": false
            };
            const fakeFunError = function(_params) {
                return Promise.reject(ddbError);
            };
            const fakeFunSuccess = function(_params) {
                return Promise.resolve({ data: null });
            };
            let putItemStub = sinon.stub().onFirstCall().callsFake(fakeFunError)
                .onSecondCall().callsFake(fakeFunSuccess);

            mockDDB(null, putItemStub, null);
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                    done();
                },
                succeed: function() {
                    const putItemArgs = putItemStub.args[0][0];
                    assert.equal(putItemArgs.called, true, 'should added the item');
                    assert.equal(putItemArgs.Key.Id.S, "c5d8e7ea-90b0-4549-9746-f67c8f6c00");
                    done();
                }
            };
            pawsStub.mock(CloudWatch, 'putMetricData', (params) => Promise.resolve(null));
            PawsCollector.load().then(async (creds) => {
                var collector = new TestCollectorNoOverrides(ctx, creds);
                try {
                    const uniqueLogs = await collector.removeDuplicatedItem(pawsMock.MOCK_LOGS, 'Id');
                    assert.equal(uniqueLogs.length, 1);
                    pawsStub.restore(CloudWatch, 'putMetricData');
                    done();
                } catch (error) {
                    pawsStub.restore(CloudWatch, 'putMetricData');
                    assert.fail(error);
                    done();
                }
            });
        });

        it('Check if ddb send error except ConditionalCheckFailedException ', function(done) {
            let ddbError = {
                "message": "The level of configured provisioned throughput for the table was exceeded. Consider increasing your provisioning level with the UpdateTable API.",
                "name": "ProvisionedThroughputExceededException",
                "time": "2021-09-01T12:34:56.789Z",
                "requestId": "12345678-1234-1234-1234-123456789012",
                "statusCode": 400,
                "retryable": true
            };
            const fakeFunError = function(_params) {
                return Promise.reject(ddbError);
            };
            const fakeFunSuccess = function(_params) {
                return Promise.resolve({ data: null });
            };
            let putItemStub = sinon.stub().onFirstCall().callsFake(fakeFunError)
                .onSecondCall().callsFake(fakeFunSuccess);

            mockDDB(null, putItemStub, null);
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                    done();
                },
                succeed: function() {
                    const putItemArgs = putItemStub.args[0][0];
                    assert.equal(putItemArgs.called, true, 'should added the item');
                    assert.equal(putItemArgs.Key.Id.S, "c5d8e7ea-90b0-4549-9746-f67c8f6c00");
                    done();
                }
            };
            pawsStub.mock(CloudWatch, 'putMetricData', (params) => Promise.resolve(null));
            PawsCollector.load().then(async (creds) => {
                var collector = new TestCollectorNoOverrides(ctx, creds);
                try {
                    await collector.removeDuplicatedItem(pawsMock.MOCK_LOGS, 'Id');
                    pawsStub.restore(CloudWatch, 'putMetricData');
                    assert.fail('Should have thrown an error');
                    done();
                } catch (error) {
                    assert.notEqual(error, null);
                    pawsStub.restore(CloudWatch, 'putMetricData');
                    done();
                }
            });
        });
    });

    describe('handle the ingest error for deduplogs for o365 collector', function() {
        afterEach(function() {
            restoreDDB();
            if (m_al_aws.AlAwsCollectorV2.prototype.processLog.restore) {
                pawsStub.restore(CloudWatch, 'putMetricData');
            }

            if (m_al_aws.AlAwsCollectorV2.prototype.processLog.restore) {
                m_al_aws.AlAwsCollectorV2.prototype.processLog.restore();
            }
        });
        it('delete the item in batches', function(done) {
            const fakeFun = function(_params) {
                return new Promise((resolve, reject) => {
                    resolve(null);
                });
            };
            const batchWriteItemStub = sinon.stub().callsFake(fakeFun);

            mockDDB(null, null, null, batchWriteItemStub);

            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                    done();
                },
                succeed: function() {
                    done();
                }
            };

            PawsCollector.load().then(async (creds) => {
                var collector = new TestCollectorNoOverrides(ctx, creds);
                await collector.deleteDedupLogItemEntry(pawsMock.MOCK_LOGS);
                sinon.assert.calledOnce(batchWriteItemStub);
                done();
            });
        });

        it('if data is more the ddb batch size and batch size byte, it should split into different batchs', function(done) {
            const fakeFun = function(_params) {
                return new Promise((resolve, reject) => {
                    resolve(null);
                });
            };
            const batchWriteItemStub = sinon.stub().callsFake(fakeFun);
            mockDDB(null, null, null, batchWriteItemStub);
            const logs = [];
            for (let i = 0; i < 30; i++) {
                pawsMock.MOCK_LOGS[0].Id = pawsMock.MOCK_LOGS[0].Id + i;
                logs.push(pawsMock.MOCK_LOGS[0]);
            }

            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                    done();
                },
                succeed: function() {
                    done();
                }
            };

            PawsCollector.load().then(async (creds) => {
                var collector = new TestCollectorNoOverrides(ctx, creds);
                await collector.deleteDedupLogItemEntry(logs);
                sinon.assert.calledTwice(batchWriteItemStub);
                done();
            });
        });

        it('it should return the error if fail to processed the item ', function() {
            let ddbError = {
                "message": "The level of configured provisioned throughput for the table was exceeded. Consider increasing your provisioning level with the UpdateTable API.",
                "name": "ProvisionedThroughputExceededException",
                "time": "2021-09-01T12:34:56.789Z",
                "requestId": "12345678-1234-1234-1234-123456789012",
                "statusCode": 400,
                "retryable": true
            };
            const fakeFunError = function(_params) {
                return new Promise((resolve, reject) => {
                    reject(ddbError);
                });
            };
            const fakeFunSuccess = function(_params) {
                return new Promise((resolve, reject) => {
                    resolve(null);
                });
            };
            let batchWriteItemStub = sinon.stub().onFirstCall().callsFake(fakeFunError)
                .onSecondCall().callsFake(fakeFunSuccess);

            mockDDB(null, null, null, batchWriteItemStub);

            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                    const batchWriteItemArgs = batchWriteItemStub.args[0][0];
                    assert.equal(batchWriteItemArgs.called, true, 'should delete the item');
                }
            };

            PawsCollector.load().then(async (creds) => {
                var collector = new TestCollectorNoOverrides(ctx, creds);
                await collector.deleteDedupLogItemEntry(pawsMock.MOCK_LOGS);
                sinon.assert.calledOnce(batchWriteItemStub);
            });
        });

        it('Check if ingest error occure for collector type o365, it should delete the item entry for failed message from ddb', function(done) {
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                    done();
                },
                succeed: function() {
                    done();
                }
            };

            process.env.paws_type_name = 'o365';
            const ingestError = {
                errorCode: 'AWSC0018',
                message: "AWSC0018 failed at logmsgs : 307 - \"{\\\"error\\\":\\\"temporary redirect\\\"}",
                httpErrorCode: 307
            };
            const fakeFunError = function(messages, formatFun, hostmetaElems) {
                return Promise.reject(ingestError);
            };
            const fakeFunSuccess = function(messages, formatFun, hostmetaElems) {
                return Promise.resolve({ data: null });
            };

            let processLog = sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'processLog').onFirstCall().callsFake(fakeFunSuccess)
                .onSecondCall().callsFake(fakeFunSuccess).onThirdCall().callsFake(fakeFunError);

            mockCloudWatch();

            const fakeFun = function(_params) {
                return new Promise((resolve, reject) => {
                    resolve(null);
                });
            };
            const batchWriteItemStub = sinon.stub().callsFake(fakeFun);

            mockDDB(null, null, null, batchWriteItemStub);

            TestCollector.load().then(async function(creds) {
                var collector = new TestCollector(ctx, creds);
                const nextState = { state: 'new-state' };
                const logs = [];
                for (let i = 0; i < 20100; i++) {
                    logs.push('log' + Math.random());
                }
                try {
                    await collector.batchLogProcess(logs, nextState, 900);
                    done(new Error('Should have thrown'));
                } catch (err) {
                    sinon.assert.calledThrice(processLog);
                    sinon.assert.callCount(batchWriteItemStub, 4);
                    assert.equal(ingestError, err);
                    pawsStub.restore(CloudWatch, 'putMetricData');
                    processLog.restore();
                    done();
                }
            });
        });

        it('If collector type other than o365 then it shoud return the same error', function() {
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                }
            };

            process.env.paws_type_name = 'okta';
            const ingestError = {
                errorCode: 'AWSC0018',
                message: "AWSC0018 failed at logmsgs : 307 - \"{\\\"error\\\":\\\"temporary redirect\\\"}",
                httpErrorCode: 307
            };

            const fakeFunError = function(messages, formatFun, hostmetaElems) {
                return Promise.reject(ingestError);
            };
            const fakeFunSuccess = function(messages, formatFun, hostmetaElems) {
                return Promise.resolve({ data: null });
            };

            let processLog = sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'processLog').onFirstCall().callsFake(fakeFunSuccess)
                .onSecondCall().callsFake(fakeFunSuccess).onThirdCall().callsFake(fakeFunError);

            mockCloudWatch();

            const fakeFun = function(_params) {
                return new Promise((resolve, reject) => {
                    resolve(null);
                });
            };
            const batchWriteItemStub = sinon.stub().callsFake(fakeFun);

            mockDDB(null, null, null, batchWriteItemStub);

            TestCollector.load().then(async function(creds) {
                var collector = new TestCollector(ctx, creds);
                const nextState = { state: 'new-state' };
                const logs = [];
                for (let i = 0; i < 20050; i++) {
                    logs.push('log' + Math.random());
                }
                try {
                    await collector.batchLogProcess(logs, nextState, 900);
                    throw new Error('Should have thrown');
                } catch (err) {
                    sinon.assert.calledThrice(processLog);
                    sinon.assert.callCount(batchWriteItemStub, 0);
                    assert.equal(ingestError, err);
                    pawsStub.restore(CloudWatch, 'putMetricData');
                    processLog.restore();
                }
            });
        });

        it('Check if "Maximum payload size exceeded" error return from al-collector.js then it should reduce the batch size and make ingest api call again', function() {
            mockDDB();
            let ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {
                }
            };
            const maxPayloadError = "Maximum payload size exceeded: 2812";

            const fakeFunError = function(messages, formatFun, hostmetaElems) {
                return Promise.reject(maxPayloadError);
            };
            const fakeFunSuccess = function(messages, formatFun, hostmetaElems) {
                return Promise.resolve({ data: null });
            };
            let processLog = sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'processLog').onFirstCall().callsFake(
                fakeFunError).onSecondCall().callsFake(fakeFunSuccess).onThirdCall().callsFake(fakeFunSuccess);

            TestCollector.load().then(async function(creds) {
                var collector = new TestCollector(ctx, creds);
                const nextState = { state: 'new-state' };
                try {
                    const result = await collector.batchLogProcess(['log1', 'log2', 'log3'], nextState, 900);
                    assert.equal(result.privCollectorState, nextState);
                    assert.equal(result.nextInvocationTimeout, 900);
                    sinon.assert.callCount(processLog, 3);
                    processLog.restore();
                } catch (err) {
                    throw err;
                }
            });
        });
    });

    describe('Azcollect state config tests', function() {
        const mockAzcollectConfig = {
            pawsCreds: { clientId: 'client-id' },
            pawsAimsCreds: { aimsAccessKey: 'key' },
            pawsConfig: {
                since: '2025-06-09T10:20:09.097Z',
                until: '2025-06-09T11:20:09.097Z'
            }
        };

        beforeEach(function() {
            process.env.collector_id = 'collector-id';
        });

        afterEach(function() {
            delete process.env.paws_use_azcollect_config;
            process.env.collector_id = 'collector-id';
            [
                m_al_aws.AlAwsCollectorV2.prototype.getCollectorConfig,
                m_al_aws.AlAwsCollectorV2.prototype.updateCollectorConfig,
                m_al_aws.AlAwsCollectorV2.prototype.register,
                TestCollector.prototype.pawsInitCollectionState,
                TestCollector.prototype._storeCollectionState,
                TestCollector.prototype.updateStateDBEntry,
                TestCollector.prototype.pawsGetLogs,
                TestCollector.prototype.checkStateSqsMessage,
                TestCollector.prototype.reportCollectionDelay
            ].forEach(fn => {
                if (fn && typeof fn.restore === 'function') {
                    fn.restore();
                }
            });
        });

        it('useAzcollectConfig is true only for yes (case and whitespace insensitive)', async function() {
            const ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function() {},
                succeed: function() {}
            };
            const creds = await TestCollector.load();
            const collector = new TestCollector(ctx, creds);

            ['yes', 'YES', ' Yes '].forEach((value) => {
                process.env.paws_use_azcollect_config = value;
                assert.equal(collector.useAzcollectConfig, true, `expected true for "${value}"`);
            });
        });

        it('useAzcollectConfig is false when unset, empty, no, true, 1, or invalid', async function() {
            const ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function() {},
                succeed: function() {}
            };
            const creds = await TestCollector.load();
            const collector = new TestCollector(ctx, creds);

            delete process.env.paws_use_azcollect_config;
            assert.equal(collector.useAzcollectConfig, false);

            ['', ' ', 'no', 'NO', 'false', 'true', 'TRUE', '1', '0', 'maybe'].forEach((value) => {
                process.env.paws_use_azcollect_config = value;
                assert.equal(collector.useAzcollectConfig, false, `expected false for "${value}"`);
            });
        });

        it('_getStateFromAzcollect maps pawsConfig and SQS retry_count', async function() {
            process.env.paws_use_azcollect_config = 'yes';
            sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'getCollectorConfig')
                .callsFake(() => Promise.resolve(mockAzcollectConfig));

            const ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function() {},
                succeed: function() {}
            };
            const creds = await TestCollector.load();
            const collector = new TestCollector(ctx, creds);

            const state = await collector._getStateFromAzcollect({
                body: JSON.stringify({ retry_count: 4 })
            });
            assert.deepStrictEqual(state, {
                priv_collector_state: mockAzcollectConfig.pawsConfig,
                retry_count: 4
            });
        });

        it('_getStateFromAzcollect returns empty priv when pawsConfig missing', async function() {
            process.env.paws_use_azcollect_config = 'yes';
            sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'getCollectorConfig')
                .callsFake(() => Promise.resolve({}));

            const ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function() {},
                succeed: function() {}
            };
            const creds = await TestCollector.load();
            const collector = new TestCollector(ctx, creds);

            const state = await collector._getStateFromAzcollect({
                body: JSON.stringify({ retry_count: 0 })
            });
            assert.deepStrictEqual(state, {
                priv_collector_state: {},
                retry_count: 0
            });
        });

        it('_getStateFromAzcollect selects stream entry from pawsConfig array', async function() {
            process.env.paws_use_azcollect_config = 'yes';
            const streamA = { stream: 'A', since: '1', until: '2' };
            const streamB = { stream: 'B', since: '3', until: '4' };
            sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'getCollectorConfig')
                .callsFake(() => Promise.resolve({ pawsConfig: [streamA, streamB] }));

            const ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function() {},
                succeed: function() {}
            };
            const creds = await TestCollector.load();
            const collector = new TestCollector(ctx, creds);

            const state = await collector._getStateFromAzcollect({
                body: JSON.stringify({ retry_count: 1, stream: 'B' })
            });
            assert.deepStrictEqual(state.priv_collector_state, streamB);
            assert.equal(state.retry_count, 1);
        });

        it('_storeStateInAzcollect puts full pawsConfig and enqueues slim SQS trigger', async function() {
            const newPrivState = {
                since: '2025-06-09T12:00:00.000Z',
                until: '2025-06-09T13:00:00.000Z'
            };
            sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'getCollectorConfig')
                .callsFake(() => Promise.resolve(mockAzcollectConfig));
            const updateStub = sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'updateCollectorConfig')
                .callsFake(() => Promise.resolve({ ok: true }));

            pawsStub.restore(SQS, 'sendMessage');
            const sendMessageStub = pawsStub.mock(SQS, 'sendMessage', function(params) {
                return Promise.resolve({});
            });

            const ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function() {},
                succeed: function() {}
            };
            const creds = await TestCollector.load();
            const collector = new TestCollector(ctx, creds);

            const result = await collector._storeStateInAzcollect(
                { retry_count: 2 },
                newPrivState,
                60
            );
            assert.deepStrictEqual(result, { ok: true });
            sinon.assert.calledOnce(updateStub);
            sinon.assert.calledWith(
                updateStub,
                {},
                sinon.match({
                    pawsCreds: mockAzcollectConfig.pawsCreds,
                    pawsAimsCreds: mockAzcollectConfig.pawsAimsCreds,
                    pawsConfig: newPrivState
                })
            );
            sinon.assert.calledOnce(sendMessageStub);
            const sqsParams = sendMessageStub.firstCall.args[0];
            assert.equal(sqsParams.DelaySeconds, 60);
            const sqsBody = JSON.parse(sqsParams.MessageBody);
            assert.deepStrictEqual(sqsBody, { retry_count: 2 });
            assert.equal(sqsBody.since, undefined);
            assert.equal(sqsBody.until, undefined);
            assert.equal(sqsBody.priv_collector_state, undefined);
        });

        it('_storeStateInAzcollect writes pawsConfig when getCollectorConfig fails', async function() {
            const newPrivState = {
                since: '2025-06-09T12:00:00.000Z',
                until: '2025-06-09T13:00:00.000Z'
            };
            sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'getCollectorConfig')
                .callsFake(() => Promise.reject(Object.assign(new Error('Request failed with status code 500'), { status: 500 })));
            const updateStub = sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'updateCollectorConfig')
                .callsFake(() => Promise.resolve({ ok: true }));

            pawsStub.restore(SQS, 'sendMessage');
            const sendMessageStub = pawsStub.mock(SQS, 'sendMessage', function() {
                return Promise.resolve({});
            });

            const ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function() {},
                succeed: function() {}
            };
            const creds = await TestCollector.load();
            const collector = new TestCollector(ctx, creds);

            const result = await collector._storeStateInAzcollect(
                { retry_count: 0 },
                newPrivState,
                30
            );
            assert.deepStrictEqual(result, { ok: true });
            sinon.assert.calledOnce(updateStub);
            sinon.assert.calledWith(
                updateStub,
                {},
                sinon.match({ pawsConfig: newPrivState })
            );
            sinon.assert.calledOnce(sendMessageStub);
        });

        it('_storeStateInAzcollect fans out slim tickets for array state and keeps since/until in azcollect', async function() {
            const states = [
                { stream: 'A', since: '2025-01-01T00:00:00.000Z', until: '2025-01-01T01:00:00.000Z' },
                { stream: 'B', since: '2025-01-01T00:00:00.000Z', until: '2025-01-01T01:00:00.000Z' }
            ];
            sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'getCollectorConfig')
                .callsFake(() => Promise.resolve({ pawsConfig: {} }));
            const updateStub = sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'updateCollectorConfig')
                .callsFake(() => Promise.resolve({ ok: true }));

            const ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function() {},
                succeed: function() {}
            };
            const creds = await TestCollector.load();
            const collector = new TestCollector(ctx, creds);

            await collector._storeStateInAzcollect({ retry_count: 0 }, states, 10);

            sinon.assert.calledWith(updateStub, {}, sinon.match({ pawsConfig: states }));
            sinon.assert.calledOnce(sqsSendMessageBatchStub);
            const entries = sqsSendMessageBatchStub.firstCall.args[0].Entries;
            assert.equal(entries.length, 2);
            entries.forEach((entry, index) => {
                const body = JSON.parse(entry.MessageBody);
                assert.equal(body.retry_count, 0);
                assert.equal(body.stream, states[index].stream);
                assert.equal(body.state_index, index);
                assert.equal(body.since, undefined);
                assert.equal(body.until, undefined);
            });
        });

        it('_storeStateInAzcollect merges single stream update into existing pawsConfig array', async function() {
            const existing = [
                { stream: 'A', since: 'old-a', until: 'old-a-u' },
                { stream: 'B', since: 'old-b', until: 'old-b-u' }
            ];
            const nextA = { stream: 'A', since: 'new-a', until: 'new-a-u' };
            sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'getCollectorConfig')
                .callsFake(() => Promise.resolve({ pawsConfig: existing }));
            const updateStub = sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'updateCollectorConfig')
                .callsFake(() => Promise.resolve({ ok: true }));

            pawsStub.restore(SQS, 'sendMessage');
            const sendMessageStub = pawsStub.mock(SQS, 'sendMessage', function() {
                return Promise.resolve({});
            });

            const ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function() {},
                succeed: function() {}
            };
            const creds = await TestCollector.load();
            const collector = new TestCollector(ctx, creds);

            await collector._storeStateInAzcollect({ retry_count: 1 }, nextA, 5);

            sinon.assert.calledWith(
                updateStub,
                {},
                sinon.match({
                    pawsConfig: [nextA, existing[1]]
                })
            );
            const ticket = JSON.parse(sendMessageStub.firstCall.args[0].MessageBody);
            assert.deepStrictEqual(ticket, { retry_count: 1, stream: 'A' });
        });

        it('_storeCollectionState routes to azcollect when flag enabled', async function() {
            process.env.paws_use_azcollect_config = 'yes';
            const ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function() {},
                succeed: function() {}
            };
            const creds = await TestCollector.load();
            const collector = new TestCollector(ctx, creds);
            const storeAzcollectStub = sinon.stub(collector, '_storeStateInAzcollect')
                .callsFake(() => Promise.resolve({ ok: true }));
            const storeSingleStub = sinon.stub(collector, '_storeCollectionStateSingle')
                .callsFake(() => Promise.resolve({}));

            await collector._storeCollectionState({}, { state: 'new-state' }, 0);

            sinon.assert.calledOnce(storeAzcollectStub);
            sinon.assert.calledWith(storeAzcollectStub, {}, { state: 'new-state' }, 0);
            sinon.assert.notCalled(storeSingleStub);
            storeAzcollectStub.restore();
            storeSingleStub.restore();
        });

        it('_storeCollectionState uses SQS path when flag disabled', async function() {
            delete process.env.paws_use_azcollect_config;
            const ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function() {},
                succeed: function() {}
            };
            const creds = await TestCollector.load();
            const collector = new TestCollector(ctx, creds);
            const storeAzcollectStub = sinon.stub(collector, '_storeStateInAzcollect')
                .callsFake(() => Promise.resolve({ ok: true }));
            const storeSingleStub = sinon.stub(collector, '_storeCollectionStateSingle')
                .callsFake(() => Promise.resolve({}));

            await collector._storeCollectionState({}, { state: 'new-state' }, 0);

            sinon.assert.notCalled(storeAzcollectStub);
            sinon.assert.calledOnce(storeSingleStub);
            storeAzcollectStub.restore();
            storeSingleStub.restore();
        });

        it('handlePollRequest loads priv from azcollect and retry_count from SQS', async function() {
            process.env.paws_use_azcollect_config = 'yes';
            process.env.collector_id = 'collector-id';
            sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'getCollectorConfig')
                .callsFake(() => Promise.resolve(mockAzcollectConfig));
            sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'updateCollectorConfig')
                .callsFake(() => Promise.resolve({ ok: true }));

            const nextPrivState = {
                since: '2025-06-09T12:00:00.000Z',
                until: '2025-06-09T13:00:00.000Z'
            };
            const getLogsStub = sinon.stub(TestCollector.prototype, 'pawsGetLogs').callsFake((state) => {
                assert.deepStrictEqual(state, mockAzcollectConfig.pawsConfig);
                return Promise.resolve([[], nextPrivState, 0]);
            });
            const updateStateStub = sinon.stub(TestCollector.prototype, 'updateStateDBEntry')
                .callsFake(() => Promise.resolve({ data: null }));
            const checkStateStub = sinon.stub(TestCollector.prototype, 'checkStateSqsMessage')
                .callsFake(() => Promise.resolve());
            const reportDelayStub = sinon.stub(TestCollector.prototype, 'reportCollectionDelay')
                .callsFake(() => Promise.resolve());

            pawsStub.restore(SQS, 'sendMessage');
            const sendMessageStub = pawsStub.mock(SQS, 'sendMessage', function(params) {
                return Promise.resolve({});
            });

            const ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function(error) {
                    assert.fail(error);
                },
                succeed: function() {},
                getRemainingTimeInMillis: () => 20000
            };
            const creds = await TestCollector.load();
            const collector = new TestCollector(ctx, creds);

            const stateMsg = pawsMock.createMockSQSRecord({
                body: JSON.stringify({ retry_count: 3 })
            });

            await collector.handlePollRequest(stateMsg);

            sinon.assert.calledOnce(getLogsStub);
            sinon.assert.calledOnce(sendMessageStub);
            const sqsBody = JSON.parse(sendMessageStub.firstCall.args[0].MessageBody);
            assert.deepStrictEqual(sqsBody, { retry_count: 0 });
            assert.equal(sqsBody.since, undefined);
            assert.equal(sqsBody.until, undefined);

            const updateCall = m_al_aws.AlAwsCollectorV2.prototype.updateCollectorConfig;
            sinon.assert.calledWith(
                updateCall,
                {},
                sinon.match({ pawsConfig: nextPrivState })
            );

            getLogsStub.restore();
            updateStateStub.restore();
            checkStateStub.restore();
            reportDelayStub.restore();
        });

        it('register with flag uses existing azcollect pawsConfig as initial state', async function() {
            process.env.paws_use_azcollect_config = 'yes';
            const registerStub = sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'register')
                .callsFake(async function() {
                    this._collectorId = 'new-collector-id';
                    process.env.collector_id = 'new-collector-id';
                    return 'new-collector-id';
                });
            const getConfigStub = sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'getCollectorConfig')
                .callsFake(() => Promise.resolve(mockAzcollectConfig));
            const initStub = sinon.stub(TestCollector.prototype, 'pawsInitCollectionState')
                .callsFake(() => Promise.resolve({ state: { since: 'local' }, nextInvocationTimeout: 1 }));
            const storeStub = sinon.stub(TestCollector.prototype, '_storeCollectionState')
                .callsFake(() => Promise.resolve({ ok: true }));

            const ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function() {},
                succeed: function() {}
            };
            const creds = await TestCollector.load();
            const collector = new TestCollector(ctx, creds);

            await collector.register(pawsMock.REGISTRATION_TEST_EVENT);

            sinon.assert.calledOnce(registerStub);
            sinon.assert.calledOnce(getConfigStub);
            sinon.assert.notCalled(initStub);
            sinon.assert.calledWith(
                storeStub,
                {},
                mockAzcollectConfig.pawsConfig,
                collector.pollInterval
            );

            registerStub.restore();
            initStub.restore();
            storeStub.restore();
        });

        it('register with flag falls back to pawsInitCollectionState when pawsConfig empty', async function() {
            process.env.paws_use_azcollect_config = 'yes';
            const registerStub = sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'register')
                .callsFake(async function() {
                    this._collectorId = 'new-collector-id';
                    process.env.collector_id = 'new-collector-id';
                    return 'new-collector-id';
                });
            sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'getCollectorConfig')
                .callsFake(() => Promise.resolve({ pawsConfig: {} }));
            const initState = { since: 'local-init', until: 'local-until' };
            const initStub = sinon.stub(TestCollector.prototype, 'pawsInitCollectionState')
                .callsFake(() => Promise.resolve({ state: initState, nextInvocationTimeout: 7 }));
            const storeStub = sinon.stub(TestCollector.prototype, '_storeCollectionState')
                .callsFake(() => Promise.resolve({ ok: true }));

            const ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function() {},
                succeed: function() {}
            };
            const creds = await TestCollector.load();
            const collector = new TestCollector(ctx, creds);

            await collector.register(pawsMock.REGISTRATION_TEST_EVENT);

            sinon.assert.calledOnce(registerStub);
            sinon.assert.calledOnce(initStub);
            sinon.assert.calledWith(storeStub, {}, initState, 7);
            assert.ok(registerStub.calledBefore(initStub));
            assert.ok(initStub.calledBefore(storeStub));

            registerStub.restore();
            initStub.restore();
            storeStub.restore();
        });

        it('register completes when getCollectorConfig fails after azcollect register', async function() {
            process.env.paws_use_azcollect_config = 'yes';
            const registerStub = sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'register')
                .callsFake(async function() {
                    this._collectorId = 'new-collector-id';
                    process.env.collector_id = 'new-collector-id';
                    return 'new-collector-id';
                });
            sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'getCollectorConfig')
                .callsFake(() => Promise.reject(Object.assign(new Error('Request failed with status code 500'), { status: 500 })));
            const initState = { since: 'local-after-500', until: 'local-until' };
            const initStub = sinon.stub(TestCollector.prototype, 'pawsInitCollectionState')
                .callsFake(() => Promise.resolve({ state: initState, nextInvocationTimeout: 5 }));
            const updateStub = sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'updateCollectorConfig')
                .callsFake(() => Promise.resolve({ ok: true }));

            pawsStub.restore(SQS, 'sendMessage');
            const sendMessageStub = pawsStub.mock(SQS, 'sendMessage', function() {
                return Promise.resolve({});
            });

            const ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function() {},
                succeed: function() {}
            };
            const creds = await TestCollector.load();
            const collector = new TestCollector(ctx, creds);

            await collector.register(pawsMock.REGISTRATION_TEST_EVENT);

            sinon.assert.calledOnce(registerStub);
            sinon.assert.calledOnce(initStub);
            sinon.assert.calledOnce(updateStub);
            sinon.assert.calledWith(
                updateStub,
                {},
                sinon.match({ pawsConfig: initState })
            );
            sinon.assert.calledOnce(sendMessageStub);
            assert.ok(registerStub.calledBefore(initStub));

            registerStub.restore();
            initStub.restore();
        });

        it('register without flag always uses pawsInitCollectionState', async function() {
            delete process.env.paws_use_azcollect_config;
            const registerStub = sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'register')
                .callsFake(async function() {
                    return 'new-collector-id';
                });
            const getConfigStub = sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'getCollectorConfig')
                .callsFake(() => Promise.resolve(mockAzcollectConfig));
            const initState = { since: 'legacy-init' };
            const initStub = sinon.stub(TestCollector.prototype, 'pawsInitCollectionState')
                .callsFake(() => Promise.resolve({ state: initState, nextInvocationTimeout: 9 }));
            const storeStub = sinon.stub(TestCollector.prototype, '_storeCollectionState')
                .callsFake(() => Promise.resolve({ ok: true }));

            const ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                fail: function() {},
                succeed: function() {}
            };
            const creds = await TestCollector.load();
            const collector = new TestCollector(ctx, creds);

            await collector.register(pawsMock.REGISTRATION_TEST_EVENT);

            sinon.assert.notCalled(getConfigStub);
            sinon.assert.calledOnce(initStub);
            sinon.assert.calledWith(storeStub, {}, initState, 9);

            registerStub.restore();
            initStub.restore();
            storeStub.restore();
        });

        it('registerSync signals CFN SUCCESS after azcollect register, then initializes state', async function() {
            process.env.paws_use_azcollect_config = 'yes';
            const registerStub = sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'register')
                .callsFake(async function() {
                    this._collectorId = 'new-collector-id';
                    process.env.collector_id = 'new-collector-id';
                    return 'new-collector-id';
                });
            const initState = { since: 'after-cfn' };
            const initStub = sinon.stub(TestCollector.prototype, 'pawsInitCollectionState')
                .callsFake(() => Promise.resolve({ state: initState, nextInvocationTimeout: 3 }));
            sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'getCollectorConfig')
                .callsFake(() => Promise.resolve({ pawsConfig: {} }));
            const storeStub = sinon.stub(TestCollector.prototype, '_storeCollectionState')
                .callsFake(() => Promise.resolve({ ok: true }));

            const ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                logStreamName: 'test-log-stream',
                fail: function() {},
                succeed: function() {}
            };
            const creds = await TestCollector.load();
            const collector = new TestCollector(ctx, creds);

            responseStub.resetHistory();
            await collector.registerSync(pawsMock.REGISTRATION_TEST_EVENT);

            sinon.assert.calledOnce(registerStub);
            sinon.assert.calledOnce(responseStub);
            assert.equal(responseStub.firstCall.args[2], m_response.SUCCESS);
            sinon.assert.calledOnce(initStub);
            sinon.assert.calledWith(storeStub, {}, initState, 3);
            assert.ok(registerStub.calledBefore(responseStub));
            assert.ok(responseStub.calledBefore(initStub));

            registerStub.restore();
            initStub.restore();
            storeStub.restore();
        });

        it('registerSync keeps CFN SUCCESS when state init fails after register', async function() {
            process.env.paws_use_azcollect_config = 'yes';
            const registerStub = sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'register')
                .callsFake(async function() {
                    this._collectorId = 'new-collector-id';
                    process.env.collector_id = 'new-collector-id';
                    return 'new-collector-id';
                });
            sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'getCollectorConfig')
                .callsFake(() => Promise.resolve({ pawsConfig: {} }));
            const initStub = sinon.stub(TestCollector.prototype, 'pawsInitCollectionState')
                .callsFake(() => Promise.reject(new Error('init failed')));

            const ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                logStreamName: 'test-log-stream',
                fail: function() {},
                succeed: function() {}
            };
            const creds = await TestCollector.load();
            const collector = new TestCollector(ctx, creds);

            responseStub.resetHistory();
            await collector.registerSync(pawsMock.REGISTRATION_TEST_EVENT);

            sinon.assert.calledOnce(registerStub);
            sinon.assert.calledOnce(responseStub);
            assert.equal(responseStub.firstCall.args[2], m_response.SUCCESS);
            sinon.assert.calledOnce(initStub);
            assert.ok(responseStub.calledBefore(initStub));

            registerStub.restore();
            initStub.restore();
        });

        it('registerSync without flag uses legacy register+SQS init before CFN SUCCESS', async function() {
            delete process.env.paws_use_azcollect_config;
            const registerStub = sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'register')
                .callsFake(async function() {
                    this._collectorId = 'legacy-collector-id';
                    process.env.collector_id = 'legacy-collector-id';
                    return 'legacy-collector-id';
                });
            const getConfigStub = sinon.stub(m_al_aws.AlAwsCollectorV2.prototype, 'getCollectorConfig')
                .callsFake(() => Promise.resolve({ pawsConfig: { since: 'should-not-use' } }));
            const initState = { since: 'legacy-sqs-init' };
            const initStub = sinon.stub(TestCollector.prototype, 'pawsInitCollectionState')
                .callsFake(() => Promise.resolve({ state: initState, nextInvocationTimeout: 11 }));
            const storeStub = sinon.stub(TestCollector.prototype, '_storeCollectionState')
                .callsFake(() => Promise.resolve({ ok: true }));

            const ctx = {
                invokedFunctionArn: pawsMock.FUNCTION_ARN,
                logStreamName: 'test-log-stream',
                fail: function() {},
                succeed: function() {}
            };
            const creds = await TestCollector.load();
            const collector = new TestCollector(ctx, creds);

            responseStub.resetHistory();
            await collector.registerSync(pawsMock.REGISTRATION_TEST_EVENT);

            sinon.assert.calledOnce(registerStub);
            sinon.assert.calledOnce(initStub);
            sinon.assert.calledWith(storeStub, {}, initState, 11);
            sinon.assert.notCalled(getConfigStub);
            sinon.assert.calledOnce(responseStub);
            assert.equal(responseStub.firstCall.args[2], m_response.SUCCESS);
            // Legacy: full register (including init/store) completes before CFN response.
            assert.ok(registerStub.calledBefore(responseStub));
            assert.ok(initStub.calledBefore(responseStub));
            assert.ok(storeStub.calledBefore(responseStub));

            registerStub.restore();
            initStub.restore();
            storeStub.restore();
        });
    });
});
