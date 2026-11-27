# ClusterNebula

A full-screen 3D clustering studio for reading CSV data as an interactive field.

## Concept

ClusterNebula turns a plain CSV into a living 3D point field. Choose three numeric features, set the number of clusters, and inspect how local k-means groups the data directly in the browser.

## Highlights

- Full-screen Three.js scene with orbit controls and motion toggle.
- CSV paste, CSV file upload, and a real sample dataset.
- Local k-means clustering with no external API.
- Cluster centroids, connection traces, hover readouts, and a silhouette score.
- Markdown report generation for quick documentation.
- Minimal creative-coding interface with a `more details / back` workbench.

## Run

```bash
npm install
npm run dev
```

Then open:

```text
http://127.0.0.1:5173
```

## Build

```bash
npm run build
```

## Sample dataset

The demo loads `public/sample.csv`: the Iris flower dataset, 150 rows (Fisher, 1936; copy via the seaborn-data collection). Four numeric measurements per flower — sepal length/width, petal length/width — plus the species. The app only clusters numeric columns, so `species` is shown in the data but not used as an axis.

## How the clustering works

- Each axis is min-max normalized to [-5, 5] before clustering, so features with different units weigh the same.
- Centroids start with k-means++ (first centroid at random, the rest picked with probability proportional to squared distance) and move until they shift less than 0.0001, up to 100 iterations.
- The reported metric is the mean silhouette score: 1 means tight, well separated clusters, 0 means overlapping clusters, negative means points likely sit in the wrong cluster. Inertia, separation and balance are also shown.
- Only numeric columns can be axes; rows must have at least 4 rows and 3 numeric columns.

## Development

```bash
npm run check
npm test
```

## Author

Alfredo Ramos Olivan
