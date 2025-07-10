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




        // ✅ GET: User Posts Count or fetch posts by email/uid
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

        // ✅ POST: Add new post with role & limit logic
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


        // Comments Post work here 
        const { ObjectId } = require('mongodb');

        // GET: Get post by id
        app.get('/posts/:id', async (req, res) => {
            const { id } = req.params;
            try {
                const post = await postsCollection.findOne({ _id: new ObjectId(id) });
                if (!post) return res.status(404).send({ error: 'Post not found' });

                // Count votes from votes map (optional if you store separately)
                post.upVote = Object.values(post.votes || {}).filter(v => v === 'up').length;
                post.downVote = Object.values(post.votes || {}).filter(v => v === 'down').length;

                res.send(post);
            } catch (error) {
                res.status(500).send({ error: error.message });
            }
        });

        // PATCH: Vote on a post (toggle up/down vote)
        app.patch('/posts/vote/:id', async (req, res) => {
            const { id } = req.params;
            const { userId, voteType } = req.body;

            if (!userId || !['up', 'down'].includes(voteType)) {
                return res.status(400).send({ error: 'Invalid vote data' });
            }

            try {
                const post = await postsCollection.findOne({ _id: new ObjectId(id) });
                if (!post) return res.status(404).send({ error: 'Post not found' });

                const votes = post.votes || {};

                const currentVote = votes[userId];

                if (currentVote === voteType) {
                    // User clicked same vote again -> remove vote (toggle off)
                    delete votes[userId];
                } else {
                    // User changed vote or new vote
                    votes[userId] = voteType;
                }

                // Update votes map in DB
                await postsCollection.updateOne(
                    { _id: new ObjectId(id) },
                    { $set: { votes } }
                );

                // Recalculate counts
                const upVoteCount = Object.values(votes).filter(v => v === 'up').length;
                const downVoteCount = Object.values(votes).filter(v => v === 'down').length;

                // Send updated post info with votes and userVote
                res.send({
                    upVote: upVoteCount,
                    downVote: downVoteCount,
                    userVote: votes[userId] || null,
                });
            } catch (error) {
                res.status(500).send({ error: error.message });
            }
        });

        // POST: Add comment
        app.post('/comments', async (req, res) => {
            const comment = req.body; // expected: { postId, author, text }
            if (!comment.postId || !comment.text) {
                return res.status(400).send({ error: 'Missing comment data' });
            }

            try {
                const result = await commentsCollection.insertOne({
                    ...comment,
                    createdAt: new Date(),
                });

                // Return the full inserted comment (with _id)
                const insertedComment = await commentsCollection.findOne({ _id: result.insertedId });
                res.send(insertedComment);
            } catch (error) {
                res.status(500).send({ error: error.message });
            }
        });

        // GET: Get comments for a post
        app.get('/comments/:postId', async (req, res) => {
            try {
                const comments = await commentsCollection
                    .find({ postId: req.params.postId })
                    .sort({ createdAt: 1 })
                    .toArray();

                res.send(comments);
            } catch (error) {
                res.status(500).send({ error: error.message });
            }
        });

        // end 



        // ✅ GET: Get all posts
        app.get('/posts', async (req, res) => {
            const posts = await postsCollection.find().toArray();  // <-- fixed here
            res.json(posts);
        });

        // ✅ GET: Get all reported comments
        app.get('/reported-comments', async (req, res) => {
            const reported = await commentsCollection.find({ reported: true }).toArray(); // <-- fixed here
            res.json(reported);
        });

        // ✅ DELETE: Post
        app.delete('/posts/:id', async (req, res) => {
            const result = await postsCollection.deleteOne({ _id: new ObjectId(req.params.id) });
            res.send(result);
        });

        // ✅ GET: Post by ID
        app.get('/post/:id', async (req, res) => {
            const result = await postsCollection.findOne({ _id: new ObjectId(req.params.id) });
            res.send(result);
        });

        // ✅ GET: Comments by postId
        app.get('/comments/:postId', async (req, res) => {
            const result = await commentsCollection.find({ postId: req.params.postId }).toArray();
            res.send(result);
        });

        // ✅ POST: Add comment
        app.post('/comments', async (req, res) => {
            const result = await commentsCollection.insertOne(req.body);
            res.send(result);
        });

        // ✅ PATCH: Report comment
        app.patch('/comments/report/:id', async (req, res) => {
            const result = await commentsCollection.updateOne(
                { _id: new ObjectId(req.params.id) },
                { $set: { reported: true, feedback: req.body.feedback } }
            );
            res.send(result);
        });



        //  Banner Button logic 

        // Aggregation to count posts per tag


        app.get('/posts', async (req, res) => {
            try {
                const { tag } = req.query;
                let query = {};

                if (tag) {
                    // Case-insensitive exact match for tag
                    query.tag = { $regex: new RegExp(`^${tag}$`, 'i') };
                }

                const posts = await postsCollection.find(query).toArray();
                res.json(posts);
            } catch (err) {
                res.status(500).json({ error: err.message });
            }
        });





        //  Banner Button logic end



        // POST: Create Stripe Payment Intent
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
                    metadata: {
                        email,
                        uid,
                    },
                });

                res.json({ clientSecret: paymentIntent.client_secret });
            } catch (error) {
                console.error('Error creating payment intent:', error);
                res.status(500).json({ error: error.message });
            }
        });


        // PATCH: Upgrade user to 'member'
        app.patch('/users/upgrade/:uid', async (req, res) => {
            const uid = req.params.uid;

            try {
                const result = await usersCollection.updateOne(
                    { uid },
                    { $set: { role: 'member' } }
                );

                if (result.modifiedCount === 0) {
                    return res.status(404).json({ error: 'User not found or already a member' });
                }

                res.json({ message: 'User upgraded to member' });
            } catch (error) {
                console.error('Error upgrading user:', error);
                res.status(500).json({ error: 'Internal server error' });
            }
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