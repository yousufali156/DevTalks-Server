const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const stripeLib = require('stripe');

dotenv.config();

const app = express();
const port = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());

const stripe = stripeLib(process.env.STRIPE_SECRET_KEY);

const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.mr3w9gn.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0`;

const client = new MongoClient(uri, {
    serverApi: {
        version: ServerApiVersion.v1,
        strict: true,
        deprecationErrors: true,
    }
});

const dbName = 'DevTalks';

async function run() {
    try {
        await client.connect();
        const db = client.db(dbName);
        const usersCollection = db.collection('users');
        const postsCollection = db.collection('posts');
        const commentsCollection = db.collection('comments');
        const announcementCollection = db.collection('announcements');

        // ✅ One-time lowercase conversion of all tags
        await postsCollection.updateMany(
            {},
            [{ $set: { tag: { $toLower: "$tag" } } }]
        );

        // ✅ Banner Tag Search + All Posts 
        app.get('/posts', async (req, res) => {
            try {
                const { tag } = req.query;
                const query = tag ? { tag: { $regex: new RegExp(`^${tag}$`, 'i') } } : {};
                const posts = await postsCollection.find(query).sort({ createdAt: -1 }).toArray();
                res.json(posts);
            } catch (err) {
                res.status(500).json({ error: err.message });
            }
        });

        // ✅ Tag counts for banner
        app.get('/posts/tag-counts', async (req, res) => {
            try {
                const result = await postsCollection.aggregate([
                    { $group: { _id: '$tag', count: { $sum: 1 } } }
                ]).toArray();

                const counts = {};
                result.forEach(item => {
                    counts[item._id.toLowerCase()] = item.count;
                });

                res.json(counts);
            } catch (err) {
                res.status(500).json({ error: err.message });
            }
        });

        // ✅ My Posts Routes 

        app.get('/myposts/:identifier', async (req, res) => {
            const identifier = req.params.identifier;
            const result = await postsCollection.find({
                $or: [
                    { authorEmail: identifier },
                    { authorUID: identifier }
                ]
            }).toArray();
            res.send(result);
        });

        app.post('/posts', async (req, res) => {
            const post = req.body;
            const identifier = post.authorEmail || post.authorUID;

            const userPosts = await postsCollection.countDocuments({
                $or: [
                    { authorEmail: identifier },
                    { authorUID: identifier }
                ]
            });

            if (userPosts >= 5 && post.role !== 'member') {
                return res.status(403).send({ message: 'Post limit reached' });
            }

            const result = await postsCollection.insertOne(post);
            res.send(result);
        });

        app.get('/posts/:id', async (req, res) => {
            try {
                const post = await postsCollection.findOne({ _id: new ObjectId(req.params.id) });
                if (!post) return res.status(404).send({ error: 'Post not found' });

                post.upVote = Object.values(post.votes || {}).filter(v => v === 'up').length;
                post.downVote = Object.values(post.votes || {}).filter(v => v === 'down').length;

                res.send(post);
            } catch (error) {
                res.status(500).send({ error: error.message });
            }
        });

        app.patch('/posts/vote/:id', async (req, res) => {
            const { id } = req.params;
            const { userId, voteType } = req.body;

            if (!userId || !['up', 'down'].includes(voteType)) {
                return res.status(400).send({ error: 'Invalid vote data' });
            }

            const post = await postsCollection.findOne({ _id: new ObjectId(id) });
            if (!post) return res.status(404).send({ error: 'Post not found' });

            const votes = post.votes || {};
            const currentVote = votes[userId];

            if (currentVote === voteType) {
                delete votes[userId];
            } else {
                votes[userId] = voteType;
            }

            await postsCollection.updateOne(
                { _id: new ObjectId(id) },
                { $set: { votes } }
            );

            const upVoteCount = Object.values(votes).filter(v => v === 'up').length;
            const downVoteCount = Object.values(votes).filter(v => v === 'down').length;

            res.send({
                upVote: upVoteCount,
                downVote: downVoteCount,
                userVote: votes[userId] || null,
            });
        });

        // comments
        app.post('/comments', async (req, res) => {
            const comment = req.body;
            if (!comment.postId || !comment.text) {
                return res.status(400).send({ error: 'Missing comment data' });
            }

            const result = await commentsCollection.insertOne({
                ...comment,
                createdAt: new Date(),
            });
            const insertedComment = await commentsCollection.findOne({ _id: result.insertedId });
            res.send(insertedComment);
        });

        // comments delete here 
        app.delete('/comments/:id', async (req, res) => {
            try {
                const result = await commentsCollection.deleteOne({ _id: new ObjectId(req.params.id) });
                res.send(result);
            } catch (err) {
                res.status(500).send({ error: err.message });
            }
        });

        // Comments report delete this 
        app.delete('/comments/:id', async (req, res) => {
            const result = await commentsCollection.deleteOne({ _id: new ObjectId(req.params.id) });
            res.send(result);
        });

        // Comments report restore this
        app.patch('/comments/restore/:id', async (req, res) => {
            const result = await commentsCollection.updateOne(
                { _id: new ObjectId(req.params.id) },
                { $set: { reported: false }, $unset: { feedback: "", reportedAt: "" } }
            );
            res.send(result);
        });

        // POST route announcement
        app.post('/announcements', async (req, res) => {
            try {
                const announcement = req.body;
                const result = await announcementCollection.insertOne(announcement);
                res.send(result);
            } catch (error) {
                console.error('POST announcement error:', error);
                res.status(500).send({ message: 'Failed to post announcement' });
            }
        });

        // GET route announcement
        app.get('/announcements', async (req, res) => {
            try {
                const result = await announcementCollection.find().toArray();
                res.send(result);
            } catch (error) {
                console.error('GET announcement error:', error);
                res.status(500).send({ message: 'Failed to get announcements' });
            }
        });

        // DELETE route announcement
        app.delete('/announcements/:id', async (req, res) => {
            const id = req.params.id;

            if (!ObjectId.isValid(id)) {
                return res.status(400).send({ message: 'Invalid ID format' });
            }

            try {
                const result = await announcementCollection.deleteOne({ _id: new ObjectId(id) });

                if (result.deletedCount === 1) {
                    res.send({ deletedCount: 1, message: 'Announcement deleted successfully' });
                } else {
                    res.status(404).send({ message: 'Announcement not found' });
                }
            } catch (error) {
                console.error('Delete error:', error);
                res.status(500).send({ error: 'Failed to delete announcement' });
            }
        });

        // PATCH route announcement (update)
        app.patch('/announcements/:id', async (req, res) => {
            const id = req.params.id;
            const updateData = req.body;

            if (!ObjectId.isValid(id)) {
                return res.status(400).send({ message: 'Invalid ID format' });
            }

            try {
                const result = await announcementCollection.updateOne(
                    { _id: new ObjectId(id) },
                    { $set: updateData }
                );

                if (result.modifiedCount > 0) {
                    res.send({ modifiedCount: result.modifiedCount, message: 'Announcement updated successfully' });
                } else {
                    res.status(404).send({ message: 'Announcement not found or data is the same' });
                }
            } catch (error) {
                console.error('Update error:', error);
                res.status(500).send({ error: 'Failed to update announcement' });
            }
        });

        // comments postId
        app.get('/comments/:postId', async (req, res) => {
            const comments = await commentsCollection
                .find({ postId: req.params.postId })
                .sort({ createdAt: 1 })
                .toArray();
            res.send(comments);
        });

        app.get('/reported-comments', async (req, res) => {
            const reported = await commentsCollection.find({ reported: true }).toArray();
            res.json(reported);
        });

        app.delete('/posts/:id', async (req, res) => {
            const result = await postsCollection.deleteOne({ _id: new ObjectId(req.params.id) });
            res.send(result);
        });

        app.patch('/comments/report/:id', async (req, res) => {
            const result = await commentsCollection.updateOne(
                { _id: new ObjectId(req.params.id) },
                { $set: { reported: true, feedback: req.body.feedback } }
            );
            res.send(result);
        });

        app.post('/create-payment-intent', async (req, res) => {
            const { amount, email, uid } = req.body;

            if (!amount || typeof amount !== 'number' || amount <= 0) {
                return res.status(400).json({ error: 'Invalid amount' });
            }

            if (!uid || !email) {
                return res.status(400).json({ error: 'User info missing' });
            }

            try {
                const paymentIntent = await stripe.paymentIntents.create({
                    amount,
                    currency: 'usd',
                    metadata: { email, uid },
                });

                res.json({ clientSecret: paymentIntent.client_secret });
            } catch (error) {
                console.error('Error creating payment intent:', error);
                res.status(500).json({ error: error.message });
            }
        });

        app.patch('/users/upgrade/:uid', async (req, res) => {
            const uid = req.params.uid;

            const result = await usersCollection.updateOne(
                { uid },
                { $set: { role: 'member' } }
            );

            if (result.modifiedCount === 0) {
                return res.status(404).json({ error: 'User not found or already a member' });
            }

            res.json({ message: 'User upgraded to member' });
        });

        app.get('/', (req, res) => {
            res.send('DevTalks API is running');
        });

        app.listen(port, () => {
            console.log(`DevTalks server running on port ${port}`);
        });
    } catch (err) {
        console.error('❌ Server Error:', err);
    }
}

run().catch(console.dir);