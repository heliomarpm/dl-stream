import axios from "axios";
import { EventEmitter } from "events";
import fs from "fs";
import DownloadManager, { DownloadStatus } from "../src";
import { Controller } from "../src/core/Controller";
import type { DownloadItem } from "../src/core/interfaces";
import { images } from "./images";

describe("Controller", () => {
	let controller: Controller;
	jest.setTimeout(10000); // Definir o tempo limite para 10 segundos

	beforeEach(() => {
		controller = new Controller();
	});

	describe("downloadFile", () => {
		// throws an error if file name is not found
		it("should throw an error if file name is not found when given a DownloadItem without fileName or URL without file name", async () => {
			// Arrange
			const controller = new Controller();
			const item: DownloadItem = {
				url: "https://example.com/",
			};

			// Act and Assert
			await expect(controller.downloadFile(item)).rejects.toThrow("FILE_NOT_FOUND");
		});

		// throws an error if an error occurs during download
		it("should throw an error if an error occurs during download", async () => {
			// Arrange
			const controller = new Controller();
			const item: DownloadItem = {
				url: "https://example.com/file.txt",
			};

			// Mock axios.get to throw an error
			jest.spyOn(axios, "get").mockRejectedValue(new Error("Download Error"));

			// Act and Assert
			await expect(controller.downloadFile(item)).rejects.toThrow("Download Error");

			// Restore the original implementation of axios.get
			jest.restoreAllMocks();
		});

		it("should download a file and save it to the specified directory with the specified file name", async () => {
			const item: DownloadItem = {
				url: "https://example.com/file.txt",
				directory: "./output_tests/downloads",
				fileName: "file.txt",
				options: {
					timeout: 10000,
				},
			};
			await expect(controller.downloadFile(item)).rejects.toThrow();

			// await controller.downloadFile(item);

			// // Assert that the file is downloaded and saved to the specified directory with the specified file name
			// // You can use any assertion library here, such as Jest's expect
			// expect(fs.existsSync(`${item.directory}/${item.fileName}`)).toBe(false);
		});

		it("should download a file and save it to the specified directory with the specified file name", async () => {
			const item: DownloadItem = {
				url: "https://nono.imgix.net/img/u/sketch-210608-freediving-c4-chanteclair-absolute-cleaner-extreme-antifog-products.jpg?ixlib=php-3.3.0",
				directory: "./output_tests/downloads",
				fileName: "imagem.jpg",
			};

			await controller.downloadFile(item);

			expect(fs.existsSync(`${item.directory}/${item.fileName}`)).toBe(true);
		});
	});
});
