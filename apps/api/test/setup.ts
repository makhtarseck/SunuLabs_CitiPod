// NestJS est en ESM, mais @nestjs/throttler est en CommonJS et l'importe par require().
// Jest refuse ce require() si NestJS est encore en cours de chargement : on le charge avant.
import 'reflect-metadata';
import '@nestjs/common';
import '@nestjs/core';
