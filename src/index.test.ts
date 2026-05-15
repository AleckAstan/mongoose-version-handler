import mongoose, {Document, Model, SaveOptions, Schema} from 'mongoose';
import {MongoMemoryServer} from 'mongodb-memory-server';
import mongooseVersionHandler from "./index";

interface TestDocument extends Document {
    name: string;
    documentVersion?: number;
    documentVersionDate?: Date;
    getVersion: (versionNumber: number) => Promise<any>;
    rollback: () => Promise<any>;
}

interface TestModel extends Model<TestDocument> {
    getHistoryModel: () => Model<any>;
}

describe('mongooseVersionHandler Plugin', () => {

    const setupTestModel = (pluginOptions?: any, modelName: string = 'Test') => {
        const testSchema = new Schema<TestDocument>({
            name: {type: String, required: true},
        });
        // Apply the plugin
        testSchema.plugin(mongooseVersionHandler, pluginOptions);
        return connection.model<TestDocument, TestModel>(modelName, testSchema);
    };

    let mongoServer: MongoMemoryServer;
    let connection: typeof mongoose;
    let TestModel: TestModel;

    beforeAll(async () => {
        mongoServer = await MongoMemoryServer.create();
        const uri = mongoServer.getUri();
        connection = await mongoose.connect(uri);
        TestModel = setupTestModel({trackDate: true, addDateToDocument: true});
    });

    afterAll(async () => {
        await connection.disconnect();
        await mongoServer.stop();
    });


    describe('save method', () => {

        it('should not create history or version when pre-save hook is disabled', async () => {
            const doc = new TestModel({name: 'unversioned Doc'});
            const created = await doc.save({disablePreSaveHook: true} as SaveOptions & { disablePreSaveHook: boolean });
            const historyModel = TestModel.getHistoryModel();
            const noHistory = await historyModel.find({parent: doc._id});
            expect(noHistory.length).toBe(0)
        });

        it('should initialize a new document with version 1 and creation date', async () => {
            const doc = new TestModel({name: 'Document 1'});
            await doc.save();
            expect(doc.documentVersion).toBe(1);
            expect(doc.documentVersionDate).toBeDefined();
            const historyModel = TestModel.getHistoryModel();
            const history = await historyModel.findOne({parent: doc._id});
            expect(history).toBeDefined();
        });

        it('should increment version and store changes on update', async () => {
            const doc = new TestModel({name: 'Document 2'});
            await doc.save();
            doc.name = 'Updated Document 2';
            await doc.save();
            expect(doc.documentVersion).toBe(2);
            const historyModel = TestModel.getHistoryModel();
            const history = await historyModel.find({parent: doc._id}).sort({version: 1});
            expect(history.length).toBe(2);
            expect(history[1].version).toBe(2);
            expect(history[1].patches).toBeDefined();
        });

        it('should include custom metadata in the version history', async () => {
            const doc = new TestModel({name: 'With metadata'});
            await doc.save({metadata: {createdBy: 'user1'}} as SaveOptions & { metadata?: Record<string, any> });
            const historyModel = TestModel.getHistoryModel();
            doc.name = 'Updated With metadata 2';
            await doc.save({metadata: {createdBy: 'user2'}} as SaveOptions & { metadata?: Record<string, any> });
            const history = await historyModel.find({parent: doc._id}).sort({version: 1});
            expect(history[0].metadata.createdBy).toBeDefined();
            expect(history[0].metadata.createdBy).toBe('user1');
            expect(history[1].metadata.createdBy).toBeDefined();
            expect(history[1].metadata.createdBy).toBe('user2');
        });


        it('should create history entries for unversioned documents upon first update', async () => {
            const doc = new TestModel({name: 'Unversioned Doc'});
            const created = await doc.save({disablePreSaveHook: true} as SaveOptions & { disablePreSaveHook: boolean });
            const historyModel = TestModel.getHistoryModel();
            created.name = 'Updated to Version 2';
            const updated = await doc.save();
            const histories = await historyModel.find({parent: doc._id});
            expect(histories.length).toBe(2);
            expect(updated.documentVersion).toBe(2);
        });

        it('should retrieve a specific version of a document', async () => {
            const doc = new TestModel({name: 'Versioned Doc'});
            const created = await doc.save();
            created.name = 'Updated to Version 2';
            const updated = await doc.save();
            const version1 = await updated.getVersion(1);
            expect(version1).toBeDefined();
            expect(version1.name).toBe('Versioned Doc');
        });

        it('should rollback to the previous version of the document', async () => {
            const doc = new TestModel({name: 'Rollback Test'});
            const saved = await doc.save();
            saved.name = 'Updated Name';
            const updated = await saved.save();
            expect(updated.documentVersion).toBe(2);
            await updated.rollback();
            const rollbacked = await TestModel.findById(updated._id);
            expect(rollbacked).toBeDefined();
            expect(rollbacked?.documentVersion).toBe(1);
            expect(rollbacked?.name).toBe('Rollback Test');
            const historyModel = TestModel.getHistoryModel();
            const remainingHistory = await historyModel.find({parent: doc._id});
            expect(remainingHistory.length).toBe(1);
        });

        it('should delete the document when rolling back from version 1', async () => {
            const doc = new TestModel({name: 'Delete on Rollback'});
            await doc.save();
            await doc.rollback();
            const foundDoc = await TestModel.findById(doc._id);
            expect(foundDoc).toBeNull();
            const historyModel = TestModel.getHistoryModel();
            const history = await historyModel.findOne({parent: doc._id});
            expect(history).toBeNull();
        });
    })

    describe('findOneAndUpdate method', () => {
        it('should increment version and store changes on update', async () => {
            const doc = new TestModel({name: 'Document 2'});
            await doc.save();
            const updated = await TestModel.findOneAndUpdate({name: 'Document 2'}, {name: 'Updated Document 2'});
            expect(updated?.documentVersion).toBe(2);
            const historyModel = TestModel.getHistoryModel();
            const history = await historyModel.find({parent: doc._id}).sort({version: 1});
            expect(history.length).toBe(2);
            expect(history[1].version).toBe(2);
            expect(history[1].patches).toBeDefined();
        });

        it('should include custom metadata in the version history', async () => {
            const doc = new TestModel({name: 'With metadata'});
            await doc.save();
            const historyModel = TestModel.getHistoryModel();
             await TestModel.findOneAndUpdate({name: 'With metadata'}, {name: 'Updated Document 2'}, {metadata: {createdBy: 'user1'}});
            const history = await historyModel.find({parent: doc._id}).sort({version: 1});
            expect(history[1].metadata.createdBy).toBeDefined();
            expect(history[1].metadata.createdBy).toBe('user1');
        });

        it('should create history entries for unversioned documents upon first update', async () => {
            const doc = new TestModel({name: 'Unversioned Doc'});
            const created = await doc.save({disablePreSaveHook: true} as SaveOptions & { disablePreSaveHook: boolean });
            const historyModel = TestModel.getHistoryModel();
            const updated = await TestModel.findOneAndUpdate({name: 'Unversioned Doc'}, {name: 'Updated Document 2'});

            const histories = await historyModel.find({parent: doc._id});
            expect(histories.length).toBe(2);
            expect(updated?.documentVersion).toBe(2);
        });
    })

    describe('getVersion bounds', () => {
        it('should throw when version number is less than 1', async () => {
            const doc = new TestModel({name: 'Bounds Doc'});
            await doc.save();
            expect(() => doc.getVersion(0)).toThrow(/cannot be smaller than 1/);
        });

        it('should throw when version number exceeds current version', async () => {
            const doc = new TestModel({name: 'Bounds Doc High'});
            await doc.save();
            expect(() => doc.getVersion(99)).toThrow(/larger than/);
        });
    });

    describe('rollback edge cases', () => {
        it('should rollback through multiple versions sequentially', async () => {
            const doc = new TestModel({name: 'v1'});
            await doc.save();
            doc.name = 'v2';
            await doc.save();
            doc.name = 'v3';
            await doc.save();
            expect(doc.documentVersion).toBe(3);

            await doc.rollback();
            let current = await TestModel.findById(doc._id);
            expect(current?.documentVersion).toBe(2);
            expect(current?.name).toBe('v2');

            await current!.rollback();
            current = await TestModel.findById(doc._id);
            expect(current?.documentVersion).toBe(1);
            expect(current?.name).toBe('v1');
        });
    });

    describe('plugin options', () => {
        it('should use a custom versionKey', async () => {
            interface CustomDoc extends Document {
                name: string;
                myVersion?: number;
            }
            const schema = new Schema<CustomDoc>({name: String});
            schema.plugin(mongooseVersionHandler, {versionKey: 'myVersion'});
            const Model = connection.model<CustomDoc>('CustomVK', schema);

            const d = new Model({name: 'custom vk'});
            await d.save();
            expect((d as any).myVersion).toBe(1);
        });

        it('should use a custom collection name for history', async () => {
            const schema = new Schema({name: String});
            schema.plugin(mongooseVersionHandler, {collection: 'my_history_coll'});
            const Model: any = connection.model('CustomColl', schema);

            const d = new Model({name: 'custom coll'});
            await d.save();
            const histModel = Model.getHistoryModel();
            expect(histModel.modelName).toBe('my_history_coll');
            const hist = await histModel.find({parent: d._id});
            expect(hist.length).toBe(1);
        });

        it('should omit date fields when trackDate is false', async () => {
            const schema = new Schema({name: String});
            schema.plugin(mongooseVersionHandler, {});
            const Model: any = connection.model('NoDate', schema);

            const d = new Model({name: 'no date'});
            await d.save();
            expect(d.documentVersionDate).toBeUndefined();
            const histModel = Model.getHistoryModel();
            const hist = await histModel.findOne({parent: d._id});
            expect(hist.date).toBeUndefined();
        });
    });

    describe('non-blocking error handling', () => {
        let errSpy: jest.SpyInstance;
        beforeEach(() => {
            errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
        });
        afterEach(() => {
            errSpy.mockRestore();
        });

        it('pre-save should not block original save when history fails', async () => {
            const schema = new Schema({name: String});
            schema.plugin(mongooseVersionHandler, {});
            const Model: any = connection.model('PreSaveErr', schema);

            const histModel = Model.getHistoryModel();
            const origSave = histModel.prototype.save;
            histModel.prototype.save = function () {
                return Promise.reject(new Error('forced history failure'));
            };

            const d = new Model({name: 'survive'});
            await expect(d.save()).resolves.toBeDefined();
            const found = await Model.findById(d._id);
            expect(found).not.toBeNull();
            expect(found.name).toBe('survive');
            expect(errSpy).toHaveBeenCalled();

            histModel.prototype.save = origSave;
        });

        it('post-findOneAndUpdate should not block update when history fails', async () => {
            const schema = new Schema({name: String});
            schema.plugin(mongooseVersionHandler, {});
            const Model: any = connection.model('PostFOAUErr', schema);

            const d = new Model({name: 'orig'});
            await d.save();

            const histModel = Model.getHistoryModel();
            const origSave = histModel.prototype.save;
            histModel.prototype.save = function () {
                return Promise.reject(new Error('forced post failure'));
            };

            const updated = await Model.findOneAndUpdate({_id: d._id}, {name: 'new'}, {new: true});
            expect(updated).not.toBeNull();
            expect(updated.name).toBe('new');
            expect(errSpy).toHaveBeenCalled();

            histModel.prototype.save = origSave;
        });

        it('findOneAndUpdate on non-existent doc should resolve to null without error', async () => {
            const fakeId = new mongoose.Types.ObjectId();
            const res = await TestModel.findOneAndUpdate({_id: fakeId}, {name: 'never'});
            expect(res).toBeNull();
        });
    });

    describe('snapshotInterval option', () => {
        it('should store snapshot on v1 and every K-th version', async () => {
            const SnapModel = setupTestModel(
                {snapshotInterval: 3},
                'SnapModel'
            );
            const doc = await new SnapModel({name: 'snap-0'}).save();
            for (let i = 1; i <= 7; i++) {
                doc.name = 'snap-' + i;
                await doc.save();
            }
            const hist = SnapModel.getHistoryModel();
            const records: any[] = await hist
                .find({parent: doc._id})
                .sort({version: 1})
                .lean();
            expect(records.length).toBe(8);
            const snapVersions = records
                .filter(r => r.snapshot)
                .map(r => r.version);
            expect(snapVersions).toEqual([1, 3, 6]);
        });

        it('should reconstruct getVersion via nearest snapshot', async () => {
            const SnapModel = connection.model<TestDocument, TestModel>('SnapModel');
            const docs = await SnapModel.find({});
            const doc = docs[0];
            const v5 = await doc.getVersion(5);
            expect(v5.name).toBe('snap-4');
            const v1 = await doc.getVersion(1);
            expect(v1.name).toBe('snap-0');
            const v8 = await doc.getVersion(8);
            expect(v8.name).toBe('snap-7');
        });

        it('should still work without snapshotInterval (back-compat)', async () => {
            const doc = new TestModel({name: 'no-snap-0'});
            await doc.save();
            doc.name = 'no-snap-1';
            await doc.save();
            const v1 = await doc.getVersion(1);
            expect(v1.name).toBe('no-snap-0');
            const v2 = await doc.getVersion(2);
            expect(v2.name).toBe('no-snap-1');
        });
    });

    describe('disablePreSaveHook on findOneAndUpdate', () => {
        it('should skip history when disablePreSaveHook is set', async () => {
            const doc = new TestModel({name: 'fou-skip'});
            await doc.save();
            const histModel = TestModel.getHistoryModel();
            const before = await histModel.countDocuments({parent: doc._id});

            await TestModel.findOneAndUpdate(
                {_id: doc._id},
                {name: 'fou-skip-updated'},
                {disablePreSaveHook: true} as any,
            );

            const after = await histModel.countDocuments({parent: doc._id});
            expect(after).toBe(before);
        });
    });
});
